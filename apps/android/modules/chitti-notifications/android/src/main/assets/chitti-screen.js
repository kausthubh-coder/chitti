(() => {
  if (window.top !== window || !location.pathname.startsWith("/screen/")) return;
  const bridge = window.chittiScreen;
  if (!bridge) return;
  const sockets = new Map();
  let nextId = 0;
  const post = (message) => bridge.postMessage(JSON.stringify(message));
  window.ReactNativeWebView = {
    postMessage: (message) => {
      if (message === "closed") post({ type: "leave" });
    },
  };
  bridge.onmessage = ({ data }) => {
    const { id, type, text, binary, code } = JSON.parse(data);
    const socket = sockets.get(id);
    if (!socket) return;
    switch (type) {
      case "open":
        socket.readyState = WebSocket.OPEN;
        socket.emit(new Event("open"));
        break;
      case "message": {
        const payload = binary ? Uint8Array.from(atob(binary), (character) => character.charCodeAt(0)).buffer : text;
        socket.emit(new MessageEvent("message", { data: payload }));
        break;
      }
      case "close":
        sockets.delete(id);
        socket.readyState = WebSocket.CLOSED;
        socket.emit(new CloseEvent("close", { code, reason: text, wasClean: code === 1000 }));
        break;
    }
  };
  window.WebSocket = class WebSocket extends EventTarget {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;
    readyState = WebSocket.CONNECTING;
    bufferedAmount = 0;
    binaryType = "arraybuffer";
    protocol = "";
    extensions = "";
    onopen = null;
    onmessage = null;
    onclose = null;
    onerror = null;
    #id = ++nextId;

    constructor(url) {
      super();
      this.url = String(url);
      sockets.set(this.#id, this);
      post({ id: this.#id, type: "open", url: this.url });
    }

    emit(event) {
      this.dispatchEvent(event);
      this[`on${event.type}`]?.call(this, event);
    }

    send(payload) {
      if (this.readyState !== WebSocket.OPEN) return;
      if (typeof payload === "string") {
        post({ id: this.#id, type: "send", text: payload });
      } else {
        const bytes = ArrayBuffer.isView(payload)
          ? new Uint8Array(payload.buffer, payload.byteOffset, payload.byteLength)
          : new Uint8Array(payload);
        let data = "";
        for (const byte of bytes) data += String.fromCharCode(byte);
        post({ id: this.#id, type: "send", binary: btoa(data) });
      }
    }

    close() {
      if (this.readyState >= WebSocket.CLOSING) return;
      this.readyState = WebSocket.CLOSED;
      sockets.delete(this.#id);
      post({ id: this.#id, type: "close" });
      this.emit(new CloseEvent("close", { code: 1000, wasClean: true }));
    }
  };
})();
