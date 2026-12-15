import ssl, socket, sys
port = int(sys.argv[1]); path = sys.argv[2]
host='127.0.0.1'
ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT); ctx.check_hostname=False; ctx.verify_mode=ssl.CERT_NONE
ctx.load_cert_chain(certfile=r'C:\Users\26736\AppData\Local\SunMoonLink\client.crt', keyfile=r'C:\Users\26736\AppData\Local\SunMoonLink\client.key')
raw=socket.create_connection((host,port),timeout=15); ss=ctx.wrap_socket(raw,server_hostname=host)
ss.sendall(f"GET {path} HTTP/1.1\r\nHost: {host}:{port}\r\nConnection: close\r\n\r\n".encode())
data=b''
while True:
    c=ss.recv(65536)
    if not c: break
    data+=c
print(data.decode('utf-8','replace')[:1500])
