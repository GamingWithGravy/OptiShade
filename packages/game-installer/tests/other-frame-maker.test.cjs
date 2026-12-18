'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { isOtherFrameMaker, parseRegQuery, otherFrameMakerSwitchedOn } = require('../src/other-frame-maker.cjs');

test('OFXR Bridge is known by its layer files, its tray manifest and its folders, not by letters in other folders', () => {
  assert.ok(isOtherFrameMaker('C:/Users/p/AppData/Local/Temp/XR_APILAYER_OFXRBridge_manual-1234-5.json'));
  assert.ok(isOtherFrameMaker('D:/Tools/OFXR Bridge/ofxr/XR_APILAYER_XRFrameBridge_diagnostic.dll'));
  assert.ok(isOtherFrameMaker('D:/Tools/ofxr-bridge/layer.json'));
  assert.ok(!isOtherFrameMaker('C:/Program Files/OpenXR-Toolkit/XR_APILAYER_MBUCCHIA_toolkit.json'));
  assert.ok(!isOtherFrameMaker('C:/Users/ofxrfan/layers/other.json'));
});

test('only a switched-on frame maker counts in reg query output', () => {
  const output = [
    '',
    'HKEY_CURRENT_USER\\SOFTWARE\\Khronos\\OpenXR\\1\\ApiLayers\\Implicit',
    '    C:\\Users\\p\\AppData\\Local\\Temp\\XR_APILAYER_OFXRBridge_manual-1-2.json    REG_DWORD    0x0',
    '    C:\\Program Files\\OpenXR-Toolkit\\XR_APILAYER_MBUCCHIA_toolkit.json    REG_DWORD    0x0',
    '    D:\\Old\\ofxr\\XR_APILAYER_XRFrameBridge.json    REG_DWORD    0x1',
    '',
  ].join('\r\n');
  assert.deepEqual(parseRegQuery(output), ['C:\\Users\\p\\AppData\\Local\\Temp\\XR_APILAYER_OFXRBridge_manual-1-2.json']);
  assert.deepEqual(parseRegQuery(output.replace('-1-2.json    REG_DWORD    0x0', '-1-2.json    REG_DWORD    0x1')), []);
});

test('the check reads both hives with reg query and nothing else', async () => {
  const calls = [];
  const run = (file, args, options, done) => {
    calls.push([file, ...args]);
    done(null, args[1].startsWith('HKLM') ? '    E:\\VR\\OFXR Bridge\\x.json    REG_DWORD    0x0\r\n' : '');
  };
  assert.equal(await otherFrameMakerSwitchedOn({ run, platform: 'win32' }), true);
  assert.deepEqual(calls.map((call) => call.slice(0, 2)), [['reg', 'query'], ['reg', 'query']]);
  assert.equal(await otherFrameMakerSwitchedOn({ run: (file, args, options, done) => done(new Error('missing')), platform: 'win32' }), false);
  assert.equal(await otherFrameMakerSwitchedOn({ platform: 'linux' }), false);
});
