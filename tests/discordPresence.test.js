'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {EventEmitter, once} = require('node:events');
const {DiscordPresence, frame, ipcPaths, CLIENT_ID} = require('../src/assets/js/utils/discordPresence.js');

class FakeSocket extends EventEmitter {
    constructor() { super(); this.writes = []; this.destroyed = false; }
    write(data) { this.writes.push(Buffer.from(data)); }
    destroy() { if (!this.destroyed) { this.destroyed = true; this.emit('close'); } }
    end(data) { this.write(data); this.destroy(); }
}
function decode(buffer) {
    return {op:buffer.readUInt32LE(0), value:JSON.parse(buffer.subarray(8).toString())};
}
test('Windows pipe and local RPC handshake, fragmented frames, game state and cleanup', () => {
    assert.equal(ipcPaths('win32')[0], '\\\\?\\pipe\\discord-ipc-0');
    let now = 1800000000000;
    const socket = new FakeSocket();
    const rpc = new DiscordPresence({paths:['pipe'],connect:()=>socket,now:()=>now});
    rpc.start();
    try {
        socket.emit('connect');
        assert.deepEqual(decode(socket.writes[0]), {op:0,value:{v:1,client_id:CLIENT_ID}});
        const ready = frame(1,{evt:'READY'});
        socket.emit('data',ready.subarray(0,5));
        assert.equal(socket.writes.length,1);
        socket.emit('data',ready.subarray(5));
        assert.equal(decode(socket.writes[1]).value.args.activity.details,'En el launcher');
        now += 6000;
        rpc.set('loading','One Block Horror');
        assert.equal(decode(socket.writes[2]).value.args.activity.details,'Preparando Minecraft');
        now += 6000;
        rpc.set('playing','One Block Horror');
        let act=decode(socket.writes[3]).value.args.activity;
        assert.equal(act.details,'Jugando Minecraft');
        assert.equal(act.state,'One Block Horror');
        rpc.set('playing','One Block Horror');
        assert.equal(socket.writes.length,4);
        socket.emit('data', frame(3,{ping:true}));
        assert.deepEqual(decode(socket.writes[4]),{op:4,value:{ping:true}});
        now += 6000;
        rpc.set('menu','One Block Horror');
        assert.equal(decode(socket.writes[5]).value.args.activity.details,'En el launcher');
    } finally { rpc.stop(); }
    assert.equal(decode(socket.writes.at(-1)).value.args.activity,null);
});
test('missing Discord socket never throws or blocks launcher', () => {
    const socket = new FakeSocket();
    const rpc = new DiscordPresence({paths:['missing'],connect:()=>socket});
    rpc.start();
    socket.emit('error',new Error('ENOENT'));
    assert.equal(rpc.ready,false);
    rpc.stop();
});
