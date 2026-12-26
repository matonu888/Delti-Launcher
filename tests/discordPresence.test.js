'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {EventEmitter, once} = require('node:events');
const {DiscordPresence, frame, ipcPaths, activityFor, CLIENT_ID, LAUNCHER_ICON} = require('../src/assets/js/utils/discordPresence.js');

const instance = {name:'One Block Horror', discordAsset:'one_block_horror'};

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
        assert.deepEqual(decode(socket.writes[1]).value.args.activity.assets,{large_image:LAUNCHER_ICON,large_text:'Delta Launcher'});
        now += 6000;
        rpc.set('loading',instance);
        assert.equal(decode(socket.writes[2]).value.args.activity.details,'Preparando Minecraft');
        now += 6000;
        rpc.set('playing',instance);
        let act=decode(socket.writes[3]).value.args.activity;
        assert.equal(act.details,'Jugando Minecraft');
        assert.equal(act.state,'One Block Horror');
        assert.deepEqual(act.assets,{large_image:instance.discordAsset,large_text:instance.name,small_image:LAUNCHER_ICON,small_text:'Delta Launcher'});
        rpc.set('playing',instance);
        assert.equal(socket.writes.length,4);
        socket.emit('data', frame(3,{ping:true}));
        assert.deepEqual(decode(socket.writes[4]),{op:4,value:{ping:true}});
        now += 6000;
        rpc.set('menu',instance);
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


test('registered Discord Art Asset keys are sent; absent or invalid keys fall back to launcher', () => {
    assert.equal(LAUNCHER_ICON,'delta_launcher');
    const a = activityFor('playing',instance,123);
    assert.equal(a.assets.large_image,instance.discordAsset);
    assert.equal(a.assets.small_image,LAUNCHER_ICON);
    assert.equal(activityFor('menu',{name:instance.name},123).state,instance.name);
    for (const discordAsset of [undefined, null, '', 'Delta_Craft', 'bad asset', 'valid_key\n', 'assets/icon.png',
        'https://matonu888.github.io/Delti-Launcher-Data/assets/a.png', 'mp:external/a', 'delta_launcher', 'a'.repeat(65)]) {
        assert.deepEqual(activityFor('menu',{...instance,discordAsset},123).assets,{large_image:LAUNCHER_ICON,large_text:'Delta Launcher'});
    }
    assert.equal(activityFor('menu',{name:instance.name,icon:'https://matonu888.github.io/Delti-Launcher-Data/assets/a.png'},123).assets.large_image,LAUNCHER_ICON);
});
test('whitelisted, locked and otherwise private instance details never reach the Discord payload', () => {
    const privateName = 'Private test instance';
    const privateAsset = 'private_instance';
    for (const flag of ['private','whitelistActive','locked']) {
        for (const mode of ['menu','loading','playing']) {
            const activity = activityFor(mode,{name:privateName,discordAsset:privateAsset,[flag]:true},123);
            assert.equal(activity.state,'Delta Launcher');
            assert.equal(activity.assets.large_image,LAUNCHER_ICON);
            assert.ok(!JSON.stringify(activity).includes(privateName));
            assert.ok(!JSON.stringify(activity).includes(privateAsset));
        }
    }
});
test('changing artwork on the same instance updates presence once without resetting elapsed time', () => {
    let now=1800000000000;
    const socket=new FakeSocket();
    const rpc=new DiscordPresence({paths:['pipe'],connect:()=>socket,now:()=>now});
    rpc.start();
    try {
        socket.emit('connect');
        socket.emit('data',frame(1,{evt:'READY'}));
        now+=6000;
        rpc.set('playing',instance);
        const initial=decode(socket.writes.at(-1)).value.args.activity;
        now+=6000;
        const changed={...instance,discordAsset:'one_block_horror_v2'};
        rpc.set('playing',changed);
        const updated=decode(socket.writes.at(-1)).value.args.activity;
        assert.equal(updated.assets.large_image,changed.discordAsset);
        assert.equal(updated.timestamps.start,initial.timestamps.start);
        const count=socket.writes.length;
        rpc.set('playing',changed);
        assert.equal(socket.writes.length,count);
        now+=6000;
        rpc.set('playing',{...changed,whitelistActive:true});
        assert.equal(decode(socket.writes.at(-1)).value.args.activity.state,'Delta Launcher');
        assert.equal(decode(socket.writes.at(-1)).value.args.activity.assets.large_image,LAUNCHER_ICON);
    } finally {rpc.stop();}
});
