# Runs argv in a pty and answers terminal queries (cursor position, device attributes)
# like an emulator, so an interactive fish reaches its prompt; types `exit` after 4 s.
import os, pty, sys, time, select
pid, fd = pty.fork()
if pid == 0:
    os.execvp(sys.argv[1], sys.argv[1:])
start = time.time(); sent_exit = False; buf = b""
while True:
    r, _, _ = select.select([fd], [], [], 0.2)
    if r:
        try: data = os.read(fd, 4096)
        except OSError: break
        if not data: break
        buf = (buf + data)[-64:]
        if b"\x1b[6n" in data: os.write(fd, b"\x1b[1;1R")
        if b"\x1b[0c" in data or b"\x1b[c" in data: os.write(fd, b"\x1b[?62c")
    if not sent_exit and time.time() - start > 4:
        os.write(fd, b"exit\r"); sent_exit = True
    if time.time() - start > 10: break
try: os.waitpid(pid, 0)
except ChildProcessError: pass
