# ローカル専用の SMTP 受け口（外へは送らない。127.0.0.1:2500）。届いたメールを引数のフォルダにファイルで残す（代替。本物のメール配送ではない）。
import asyncio, os, sys, time
OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)
async def handle(r, w):
    w.write(b"220 local-smtp\r\n"); await w.drain()
    data_mode = False; buf = []
    while True:
        line = await r.readline()
        if not line: break
        if data_mode:
            if line in (b".\r\n", b".\n"):
                p = os.path.join(OUT, f"{time.time():.6f}.eml")
                open(p, "wb").write(b"".join(buf)); buf = []; data_mode = False
                w.write(b"250 OK\r\n"); await w.drain(); continue
            buf.append(line[1:] if line.startswith(b"..") else line); continue
        cmd = line.strip().upper()
        if cmd.startswith(b"EHLO"): w.write(b"250-local\r\n250 AUTH PLAIN LOGIN\r\n")
        elif cmd.startswith(b"HELO"): w.write(b"250 local\r\n")
        elif cmd.startswith(b"AUTH"): w.write(b"235 OK\r\n")
        elif cmd == b"DATA": data_mode = True; w.write(b"354 go\r\n")
        elif cmd == b"QUIT": w.write(b"221 bye\r\n"); await w.drain(); break
        else: w.write(b"250 OK\r\n")
        await w.drain()
    w.close()
async def main():
    s = await asyncio.start_server(handle, "127.0.0.1", 2500)
    async with s: await s.serve_forever()
asyncio.run(main())
