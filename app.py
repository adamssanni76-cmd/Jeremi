from flask import Flask, render_template, request
from flask_socketio import SocketIO, emit, join_room
import uuid, copy, sys, os, random

sys.path.insert(0, os.path.dirname(__file__))
from jeremi_updated import (
    all_tiles, build_bag, create_board, deal_tiles,
    validate_word, calculate_score, get_word_tiles,
    get_all_new_words, detect_processes,
    replenish_hand, withdraw_tiles,
    VOWELS, VALID_DIACRITIC_COMBOS, validate_diacritic,
    determine_first_player
)
import unicodedata

app = Flask(__name__)
app.secret_key = os.environ.get('SECRET_KEY', 'jeremi-2025')
socketio = SocketIO(app, cors_allowed_origins="*", async_mode='gevent')
rooms = {}

def serialize_board(board):
    result = []
    for row in board:
        r = []
        for cell in row:
            if cell is None:
                r.append(None)
            elif isinstance(cell, dict):
                r.append(cell)
            else:
                r.append({"bonus": cell})
        result.append(r)
    return result

def broadcast_state(room_id):
    room = rooms[room_id]
    _, bs = create_board()
    bonus_map = {f"{r},{c}": v for (r,c),v in bs.items()}
    socketio.emit("game_state", {
        "board":        serialize_board(room["board"]),
        "players":      [{"name":p["name"],"score":p["score"],"tiles":len(p["hand"])} for p in room["players"]],
        "current_turn": room["current_turn"],
        "bag_count":    len(room["bag"]),
        "turn_number":  room["turn_number"],
        "bonus_squares":bonus_map,
    }, room=room_id)

def send_hand(room_id, idx):
    room = rooms[room_id]
    player = room["players"][idx]
    sid = room["sids"][idx]
    hand = [{"symbol": t.get("symbol") or "BLANK", "points": t["points"], "type": t["type"]} for t in player["hand"]]
    # Send to specific player only (their private hand)
    socketio.emit("your_hand", {"hand": hand, "player_index": idx}, to=sid)

@app.route("/")
def index():
    return render_template("index.html")

@app.route("/sw.js")
def service_worker():
    from flask import send_from_directory
    return send_from_directory('static', 'sw.js', mimetype='application/javascript')

@socketio.on("request_hand")
def on_request_hand(data):
    room_id = data.get("room_id")
    pi = data.get("player_index")
    if room_id not in rooms: return
    room = rooms[room_id]
    if pi is None or pi >= len(room["players"]): return
    send_hand(room_id, pi)

@socketio.on("create_room")
def on_create(data):
    room_id = str(uuid.uuid4())[:6].upper()
    board, bs = create_board()
    rooms[room_id] = {
        "board": board, "bonus_squares": bs, "bag": build_bag(),
        "players": [], "sids": [], "current_turn": 0,
        "turn_number": 1, "consecutive_passes": 0,
        "started": False, "placed_this_turn": [], "history": []
    }
    join_room(room_id)
    rooms[room_id]["players"].append({"name": data["name"], "score": 0, "hand": [], "skip_next": False})
    rooms[room_id]["sids"].append(request.sid)
    emit("room_created", {"room_id": room_id, "player_index": 0})
    socketio.emit("room_update", {"players": [p["name"] for p in rooms[room_id]["players"]]}, room=room_id)

@socketio.on("join_room_game")
def on_join(data):
    room_id = data["room_id"].upper()
    if room_id not in rooms:
        emit("error", {"msg": f"Room {room_id} not found."}); return
    room = rooms[room_id]
    if room["started"]:
        emit("error", {"msg": "Game already started."}); return
    if len(room["players"]) >= 4:
        emit("error", {"msg": "Room is full."}); return
    join_room(room_id)
    idx = len(room["players"])
    room["players"].append({"name": data["name"], "score": 0, "hand": [], "skip_next": False})
    room["sids"].append(request.sid)
    emit("room_joined", {"room_id": room_id, "player_index": idx})
    socketio.emit("room_update", {"players": [p["name"] for p in room["players"]]}, room=room_id)

@socketio.on("start_game")
def on_start(data):
    room_id = data["room_id"]
    room = rooms.get(room_id)
    if not room or len(room["players"]) < 2:
        emit("error", {"msg": "Need at least 2 players."}); return
    first = determine_first_player(room["players"], room["bag"])
    fi = next(i for i,p in enumerate(room["players"]) if p["name"] == first["name"])
    room["players"] = room["players"][fi:] + room["players"][:fi]
    room["sids"]    = room["sids"][fi:]    + room["sids"][:fi]
    for p in room["players"]:
        random.shuffle(room["bag"])
        p["hand"] = deal_tiles(room["bag"], 9)
    room["started"] = True
    socketio.emit("game_started", {
        "players": [p["name"] for p in room["players"]],
        "first": room["players"][0]["name"]
    }, room=room_id)
    broadcast_state(room_id)
    # Tell each player their updated index after reordering, then send hand
    for i in range(len(room["players"])):
        sid = room["sids"][i]
        socketio.emit("your_index", {"player_index": i, "name": room["players"][i]["name"]}, to=sid)
        send_hand(room_id, i)
    first_sid = room["sids"][0]
    socketio.emit("your_turn", {"player": room["players"][0]["name"], "player_index": 0}, to=first_sid)

@socketio.on("place_tile")
def on_place(data):
    room_id = data["room_id"]
    pi  = data["player_index"]
    row = data["row"]
    col = data["col"]
    room = rooms.get(room_id)
    if not room or room["current_turn"] != pi:
        emit("error", {"msg": "Not your turn!"}); return
    player = room["players"][pi]
    board  = room["board"]
    cell   = board[row][col]

    # Client can send tile directly (real-time sync) or tile_index
    if "tile" in data and data["tile"]:
        tile = copy.deepcopy(data["tile"])
        # Remove from hand if matching
        for i, t in enumerate(player["hand"]):
            if t.get("symbol") == tile.get("symbol"):
                player["hand"].pop(i); break
    elif "tile_index" in data:
        ti = data["tile_index"]
        if ti < 0 or ti >= len(player["hand"]):
            emit("error", {"msg": "Invalid tile."}); return
        tile = copy.deepcopy(player["hand"][ti])
        player["hand"].pop(ti)
    else:
        emit("error", {"msg": "No tile data."}); return
    if tile["type"] == "diacritic":
        if not isinstance(cell, dict) or "symbol" not in cell:
            # tile was already popped — put it back
            player["hand"].insert(ti if ti < len(player["hand"]) else len(player["hand"]), tile)
            emit("error", {"msg": "Diacritic must go on an existing tile!"}); return
        valid, reason = validate_diacritic(tile["symbol"], cell["symbol"], cell["type"], row, col, board)
        if not valid:
            player["hand"].insert(ti if ti < len(player["hand"]) else len(player["hand"]), tile)
            emit("error", {"msg": reason}); return
        prev_symbol = cell["symbol"]
        prev_points = cell["points"]
        cell["symbol"] = unicodedata.normalize("NFC", cell["symbol"] + tile["symbol"])
        cell["diacritic"] = tile["symbol"]
        cell["points"] += tile["points"]
        # tile already popped above — do NOT pop again
        room["placed_this_turn"].append({
            "tile": copy.deepcopy(tile),   # the diacritic tile itself (for hand restore)
            "row": row, "col": col,
            "bonus": room["bonus_squares"].get((row, col)),
            "isDiac": True,
            "prev_symbol": prev_symbol,
            "prev_points": prev_points,
        })
    else:
        if isinstance(cell, dict) and "symbol" in cell:
            # tile already popped — put it back
            player["hand"].insert(ti if ti < len(player["hand"]) else len(player["hand"]), tile)
            emit("error", {"msg": "Square already occupied!"}); return
        board[row][col] = tile
        # tile already popped above — do NOT pop again
        room["placed_this_turn"].append({"tile": tile, "row": row, "col": col, "bonus": room["bonus_squares"].get((row,col))})
    # Broadcast to ALL players so board syncs in real-time
    broadcast_state(room_id)
    # Send updated hand only to the player who placed
    send_hand(room_id, pi)
    # Notify all players a tile was placed (for visual feedback)
    # Get the actual cell content after modification
    final_cell = board[row][col] if isinstance(board[row][col], dict) else tile
    socketio.emit("tile_placed", {
        "player_index": pi,
        "row": row,
        "col": col,
        "tile": {"symbol": final_cell.get("symbol"), "points": final_cell.get("points"), "type": final_cell.get("type")}
    }, room=room_id)

@socketio.on("undo_tile")
def on_undo(data):
    room_id, pi = data["room_id"], data["player_index"]
    room = rooms.get(room_id)
    if not room or room["current_turn"] != pi: return
    placed = room["placed_this_turn"]
    if not placed: emit("error", {"msg": "Nothing to undo!"}); return
    last = placed.pop()
    bonus = room["bonus_squares"].get((last["row"], last["col"]))
    room["board"][last["row"]][last["col"]] = bonus if bonus else None
    if not last.get("isDiac") and last["tile"].get("type") != "boundary":
        room["players"][pi]["hand"].append(last["tile"])
    broadcast_state(room_id)
    send_hand(room_id, pi)

@socketio.on("submit_word")
def on_submit(data):
    room_id, pi = data["room_id"], data["player_index"]
    room = rooms.get(room_id)
    if not room or room["current_turn"] != pi: return
    placed = room["placed_this_turn"]
    if not placed: emit("error", {"msg": "No tiles placed!"}); return
    board, bs, player = room["board"], room["bonus_squares"], room["players"][pi]
    all_words = get_all_new_words(placed, board, bs)
    # Validate now while we have fresh word data — but do NOT reject.
    # Store the result so the challenge handler can use it without re-validating.
    word_is_valid = True
    invalid_reason = ""
    for wt in all_words:
        v, reason = validate_word(wt, board)
        if not v:
            word_is_valid = False
            invalid_reason = reason
            break
    score = calculate_score(placed, board, bs)
    if len([p for p in placed if not p.get("isDiac")]) == 9: score += 30
    # Do NOT commit the score yet — wait for challenge resolution.
    # Score is added in on_challenge_response only if the word stands.
    replenish_hand(player, room["bag"])
    # Build word strings for ALL words formed (main + side words)
    all_word_strs = []
    for wt in all_words:
        ws = "".join(t["tile"]["symbol"] for t in wt if t["tile"].get("type") != "boundary")
        if ws:
            all_word_strs.append(f"/{ws}/")
    word_str = " + ".join(all_word_strs) if all_word_strs else ""
    procs = []
    for wt in all_words: procs.extend(detect_processes(wt, board))

    # Snapshot placed tiles NOW, before clearing placed_this_turn
    placed_snapshot = []
    for pt in placed:
        entry = {
            "tile": dict(pt["tile"]),
            "row": pt["row"], "col": pt["col"],
            "bonus": pt.get("bonus"),
            "isDiac": pt.get("isDiac", False),
        }
        if pt.get("isDiac"):
            entry["prev_symbol"] = pt.get("prev_symbol")
            entry["prev_points"] = pt.get("prev_points")
        placed_snapshot.append(entry)

    room["placed_this_turn"] = []
    room["consecutive_passes"] = 0
    room["history"].append({"turn": room["turn_number"], "player": player["name"], "word": word_str, "score": score})

    room["pending_play"] = {
        "player_index": pi,
        "word": word_str,
        "words": all_word_strs,
        "score": score,
        "processes": ", ".join(sorted(set(procs))).replace("_"," "),
        "challenges_received": {},
        "num_other_players": len(room["players"]) - 1,
        "placed_tiles": placed_snapshot,
        "word_is_valid": word_is_valid,
        "invalid_reason": invalid_reason,
    }

    # Broadcast challenge window to all players
    # word_played fires after challenge is resolved (see on_challenge_response)
    socketio.emit("challenge_window", {
        "player": player["name"],
        "word": word_str,
        "words": all_word_strs,
        "score": score,
        "processes": ", ".join(sorted(set(procs))).replace("_"," "),
        "player_index": pi,
    }, room=room_id)

@socketio.on("pass_turn")
def on_pass(data):
    room_id, pi = data["room_id"], data["player_index"]
    room = rooms.get(room_id)
    if not room or room["current_turn"] != pi: return
    player = room["players"][pi]
    for pt in room["placed_this_turn"]:
        bonus = room["bonus_squares"].get((pt["row"], pt["col"]))
        room["board"][pt["row"]][pt["col"]] = bonus if bonus else None
        if pt["tile"].get("type") != "boundary" and not pt.get("isDiac"):
            player["hand"].append(pt["tile"])
    room["placed_this_turn"] = []
    room["consecutive_passes"] += 1
    socketio.emit("player_passed", {"player": player["name"]}, room=room_id)
    _next_turn(room_id)

@socketio.on("replace_tiles")
def on_replace(data):
    room_id, pi, indices = data["room_id"], data["player_index"], data.get("indices", [])
    room = rooms.get(room_id)
    if not room or room["current_turn"] != pi: return
    player = room["players"][pi]
    valid = [i for i in indices if 0 <= i < len(player["hand"])]
    returned = [player["hand"].pop(i) for i in sorted(valid, reverse=True)]
    player["hand"].extend(deal_tiles(room["bag"], len(returned)))
    room["bag"].extend(returned); random.shuffle(room["bag"])
    socketio.emit("tiles_replaced", {"player": player["name"], "count": len(returned)}, room=room_id)
    send_hand(room_id, pi)
    _next_turn(room_id)

@socketio.on("challenge_response")
def on_challenge_response(data):
    room_id      = data["room_id"]
    pi           = data["player_index"]
    challenged   = data["challenged"]  # True = challenge, False = accept
    room         = rooms.get(room_id)
    if not room or "pending_play" not in room: return

    pending = room["pending_play"]
    pending["challenges_received"][pi] = challenged

    # Check if all other players have responded
    if len(pending["challenges_received"]) >= pending["num_other_players"]:
        # Check if anyone challenged
        word_valid = True  # default — set properly inside challenge block
        if any(pending["challenges_received"].values()):
            acting_player = room["players"][pending["player_index"]]
            challenger_idx = next(i for i,v in pending["challenges_received"].items() if v)
            challenger = room["players"][challenger_idx]

            # Use the validity result stored at submission time
            # (re-validating after tiles are on the board doesn't work reliably)
            word_valid = pending.get("word_is_valid", True)

            if not word_valid:
                # Challenge UPHELD — remove tiles from board, restore hand, deduct score as penalty
                board = room["board"]
                bs    = room["bonus_squares"]
                for pt in reversed(pending.get("placed_tiles", [])):
                    r, c = pt["row"], pt["col"]
                    if pt.get("isDiac"):
                        if isinstance(board[r][c], dict):
                            board[r][c]["symbol"] = pt.get("prev_symbol", board[r][c]["symbol"])
                            board[r][c]["points"]  = pt.get("prev_points", board[r][c]["points"])
                            board[r][c].pop("diacritic", None)
                    else:
                        bonus = bs.get((r, c))
                        board[r][c] = {"bonus": bonus} if bonus else None
                    tile = pt.get("tile")
                    if tile and tile.get("type") != "boundary":
                        acting_player["hand"].append(copy.deepcopy(tile))

                # Score was NOT added at submission — deduct it now as the penalty
                acting_player["score"] -= pending["score"]
                acting_player["skip_next"] = True
                socketio.emit("challenge_result", {
                    "upheld": True,
                    "challenger": challenger["name"],
                    "player": acting_player["name"],
                    "score_lost": pending["score"],
                    "message": f"Challenge upheld! /{pending['word']}/ is invalid"
                               f"{': ' + pending['invalid_reason'] if pending.get('invalid_reason') else ''}. "
                               f"{acting_player['name']} loses {pending['score']} pts and next turn."
                }, room=room_id)
            else:
                # Challenge FAILED — word stands, commit the word player's score now
                acting_player["score"] += pending["score"]
                # Challenger loses their next turn as penalty
                challenger["score"] -= pending["score"]
                challenger["skip_next"] = True
                socketio.emit("challenge_result", {
                    "upheld": False,
                    "challenger": challenger["name"],
                    "player": acting_player["name"],
                    "word": f"/{pending['word']}/",
                    "score": pending["score"],
                    "message": f"Challenge failed! /{pending['word']}/ is valid. "
                               f"{challenger['name']} loses {pending['score']} pts and next turn."
                }, room=room_id)
        else:
            # No challenge — word stands, commit score now
            room["players"][pending["player_index"]]["score"] += pending["score"]
            socketio.emit("challenge_result", {
                "upheld": False,
                "player": room["players"][pending["player_index"]]["name"],
                "word": pending["word"],
                "words": pending.get("words", [pending["word"]]),
                "score": pending["score"],
                "processes": pending["processes"],
                "message": "Word accepted!"
            }, room=room_id)

        # Emit word_played for the log only when the word stands (no challenge, or challenge failed)
        someone_challenged = any(pending["challenges_received"].values())
        word_stood = (not someone_challenged) or (someone_challenged and word_valid)
        if word_stood:
            socketio.emit("word_played", {
                "player": room["players"][pending["player_index"]]["name"],
                "word": pending["word"],
                "words": pending.get("words", [pending["word"]]),
                "score": pending["score"],
                "processes": pending["processes"],
            }, room=room_id)

        # Clear pending and advance turn
        del room["pending_play"]
        broadcast_state(room_id)
        _next_turn(room_id)


def _next_turn(room_id):
    room = rooms[room_id]
    n = len(room["players"])
    if room["consecutive_passes"] >= n * 2:
        _end_game(room_id, "all_passed"); return
    if not room["bag"]:
        for p in room["players"]:
            if not p["hand"]: _end_game(room_id, p["name"]); return
    room["current_turn"] = (room["current_turn"] + 1) % n
    room["turn_number"] += 1
    np = room["players"][room["current_turn"]]
    if np.get("skip_next"):
        np["skip_next"] = False
        socketio.emit("turn_skipped", {"player": np["name"]}, room=room_id)
        _next_turn(room_id); return
    broadcast_state(room_id)
    next_sid = room["sids"][room["current_turn"]]
    socketio.emit("your_turn", {"player": np["name"], "player_index": room["current_turn"]}, to=next_sid)
    socketio.emit("your_turn", {"player": np["name"], "player_index": room["current_turn"]}, room=room_id)

def _end_game(room_id, reason):
    room = rooms[room_id]
    finisher = next((p for p in room["players"] if p["name"] == reason), None)
    total = 0
    deductions = []
    for p in room["players"]:
        if p["hand"]:
            left = sum(t["points"] for t in p["hand"])
            p["score"] -= left; total += left
            deductions.append({"name": p["name"], "deduction": left})
    if finisher: finisher["score"] += total
    scores = sorted([{"name": p["name"], "score": p["score"]} for p in room["players"]], key=lambda x: -x["score"])
    socketio.emit("game_over", {
        "reason": reason, "final_scores": scores,
        "winner": scores[0]["name"], "deductions": deductions
    }, room=room_id)

if __name__ == "__main__":
    port = int(os.environ.get("PORT", 5000))
    print(f"JEREMI server starting at http://localhost:{port}")
    socketio.run(app, debug=False, host="0.0.0.0", port=port)
