#!/usr/bin/env python3
"""
Builds the Engine fixtures beside this script (schema 1.x, schema 2.x with linked lists, and two with nothing to recover):

  engine-schema1.db       Playlist + PlaylistTrackList, and crates with CrateParentList
  engine-schema1-hier.db  crates only, nested three deep with CrateHierarchy alone
  engine-linked.db        schema 2.x: rows stored OUT of order, order carried by nextListId / nextEntityId,
                          including a cycle with no head, a link to a deleted row, and a parent cycle
  engine-noplaylists.db   tracks and an Information table, no playlist tables
  engine-notracks.db      neither tracks nor playlists

Run:  python3 -I src/test/fixtures/make-engine-schema1.py

The table layout follows the Mixxx wiki's "Engine Library Format" page (schema 1.x).
It is NOT copied from a real Engine drive and nobody has checked it against one. Column
ORDER is deliberately unlike the schema-2 fixture, and some columns are left out, because
the reader must look columns up by name. Track names are invented.
"""
import os
import sqlite3

HERE = os.path.dirname(os.path.abspath(__file__))


def fresh(name):
    path = os.path.join(HERE, name)
    if os.path.exists(path):
        os.remove(path)
    db = sqlite3.connect(path)
    db.execute("PRAGMA page_size = 1024")
    return path, db


TRACK = (
    "CREATE TABLE Track (title TEXT, id INTEGER PRIMARY KEY AUTOINCREMENT, artist TEXT, path TEXT, "
    "filename TEXT, bpmAnalyzed REAL, bpm INTEGER, length INTEGER, rating INTEGER)"
)
TRACKS = [
    (1, "Glass Harbour", "Nova Quill", "../Contents/Nova Quill/Glass Harbour.mp3", "Glass Harbour.mp3", 124.02, 124, 301, 60),
    (2, "Paper Moons", "Nova Quill", "../Contents/Nova Quill/Paper Moons.mp3", "Paper Moons.mp3", 0.0, 128, 255, 80),
    (3, "Slow Lanterns", "Ivo Marsh", "../Music/Slow Lanterns.wav", "Slow Lanterns.wav", 98.5, 99, 410, 0),
    (4, "Copper Rain", "Ivo Marsh", "../Contents/Ivo Marsh/Copper Rain.aiff", "Copper Rain.aiff", 132.0, 132, 280, 100),
]


def put_tracks(db):
    db.execute(TRACK)
    for tid, title, artist, path, fn, bpma, bpm, length, rating in TRACKS:
        db.execute(
            "INSERT INTO Track (id, title, artist, path, filename, bpmAnalyzed, bpm, length, rating) VALUES (?,?,?,?,?,?,?,?,?)",
            (tid, title, artist, path, fn, bpma, bpm, length, rating),
        )


def main():
    path, db = fresh("engine-schema1.db")
    put_tracks(db)
    db.execute(
        "CREATE TABLE Playlist (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT, parentListId INTEGER, "
        "isPersisted NUMERIC, nextListId INTEGER, lastEditTime DATETIME)"
    )
    db.execute(
        "CREATE TABLE PlaylistTrackList (playlistId INTEGER, trackId INTEGER, trackIdInOriginDatabase INTEGER, "
        "databaseUuid TEXT, trackNumber INTEGER)"
    )
    db.executemany(
        "INSERT INTO Playlist (id, title, parentListId, isPersisted, nextListId) VALUES (?,?,?,?,?)",
        [(1, "Warm Up", 0, 1, 0), (2, "Peak Hour", 0, 1, 0)],
    )
    # Inserted OUT of trackNumber order on purpose: order comes from trackNumber.
    db.executemany(
        "INSERT INTO PlaylistTrackList VALUES (?,?,?,?,?)",
        [(1, 3, 3, "u", 3), (1, 1, 1, "u", 1), (1, 2, 2, "u", 2), (2, 4, 4, "u", 1), (2, 1, 1, "u", 2)],
    )
    db.execute("CREATE TABLE Crate (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT, path TEXT)")
    db.execute("CREATE TABLE CrateTrackList (crateId INTEGER, trackId INTEGER)")
    db.execute("CREATE TABLE CrateParentList (crateOriginId INTEGER, crateParentId INTEGER)")
    db.execute("CREATE TABLE CrateHierarchy (crateId INTEGER, crateIdChild INTEGER)")
    db.executemany("INSERT INTO Crate (id, title, path) VALUES (?,?,?)", [(1, "Sets", "Sets;"), (2, "Friday", "Sets;Friday;"), (3, "Crate Loose", "Crate Loose;")])
    db.executemany("INSERT INTO CrateTrackList VALUES (?,?)", [(2, 2), (2, 4), (3, 3)])
    db.executemany("INSERT INTO CrateParentList VALUES (?,?)", [(1, 1), (2, 1), (3, 0)])
    db.executemany("INSERT INTO CrateHierarchy VALUES (?,?)", [(1, 2)])
    db.commit()
    db.close()

    path, db = fresh("engine-schema1-hier.db")
    put_tracks(db)
    db.execute("CREATE TABLE Crate (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT, path TEXT)")
    db.execute("CREATE TABLE CrateTrackList (crateId INTEGER, trackId INTEGER)")
    db.execute("CREATE TABLE CrateHierarchy (crateId INTEGER, crateIdChild INTEGER)")
    db.executemany("INSERT INTO Crate (id, title, path) VALUES (?,?,?)", [(1, "Year", "Year;"), (2, "Month", "Year;Month;"), (3, "Night", "Year;Month;Night;")])
    db.executemany("INSERT INTO CrateTrackList VALUES (?,?)", [(3, 1), (3, 2)])
    # Every ancestor is listed against every descendant.
    db.executemany("INSERT INTO CrateHierarchy VALUES (?,?)", [(1, 2), (1, 3), (2, 3)])
    db.commit()
    db.close()


def linked():
    path, db = fresh("engine-linked.db")
    put_tracks(db)
    db.execute(
        "CREATE TABLE Playlist (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT, parentListId INTEGER, "
        "isPersisted NUMERIC, nextListId INTEGER, lastEditTime DATETIME)"
    )
    db.execute(
        "CREATE TABLE PlaylistEntity (id INTEGER PRIMARY KEY AUTOINCREMENT, listId INTEGER, trackId INTEGER, "
        "databaseUuid TEXT, nextEntityId INTEGER, membershipReference INTEGER)"
    )
    # Top level, chain order Zulu(3) -> Alpha(1) -> Mike(2); stored 2, 3, 1.
    # Alpha has a child, "Inner"(4). Two lists, 5 and 6, point at each other as parents (a cycle).
    db.executemany(
        "INSERT INTO Playlist (id, title, parentListId, isPersisted, nextListId) VALUES (?,?,?,?,?)",
        [
            (2, "Mike", 0, 1, 0),
            (3, "Zulu", 0, 1, 1),
            (1, "Alpha", 0, 1, 2),
            (4, "Inner", 1, 1, 0),
            (5, "Loop One", 6, 1, 0),
            (6, "Loop Two", 5, 1, 0),
        ],
    )
    # List 1: chain 11 -> 12 -> 10 gives tracks 1, 2, 3 although the rows are stored 10, 11, 12.
    # List 2: 20 and 21 point at each other: no head. They keep row order.
    # List 3: 30 -> 99 (a deleted row), and 31 is not pointed at by anyone: two heads.
    db.executemany(
        "INSERT INTO PlaylistEntity (id, listId, trackId, databaseUuid, nextEntityId, membershipReference) VALUES (?,?,?,?,?,?)",
        [
            (10, 1, 3, "u", 0, 0),
            (11, 1, 1, "u", 12, 0),
            (12, 1, 2, "u", 10, 0),
            (20, 2, 4, "u", 21, 0),
            (21, 2, 1, "u", 20, 0),
            (30, 3, 2, "u", 99, 0),
            (31, 3, 3, "u", 0, 0),
        ],
    )
    db.commit()
    db.close()


def odd():
    # Tracks but no playlist table this reader knows, and a database with no Track table at all.
    path, db = fresh("engine-noplaylists.db")
    put_tracks(db)
    db.execute("CREATE TABLE Information (id INTEGER PRIMARY KEY AUTOINCREMENT, uuid TEXT, schemaVersionMajor INTEGER)")
    db.execute("INSERT INTO Information (uuid, schemaVersionMajor) VALUES ('invented', 9)")
    db.commit()
    db.close()
    path, db = fresh("engine-notracks.db")
    db.execute("CREATE TABLE Information (id INTEGER PRIMARY KEY AUTOINCREMENT, uuid TEXT, schemaVersionMajor INTEGER)")
    db.execute("CREATE TABLE Settings (name TEXT, value TEXT)")
    db.execute("INSERT INTO Information (uuid, schemaVersionMajor) VALUES ('invented', 9)")
    db.commit()
    db.close()


main()
linked()
odd()
