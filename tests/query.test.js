import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyQuery,
  detectSource,
  isPrivateAddress,
  verifyPublicUrl,
} from '../src/utils/query.js';

test('classifyQuery: kaynaklarına göre https URL sınıflandırır', () => {
  assert.deepEqual(classifyQuery('https://www.youtube.com/watch?v=abc'), {
    kind: 'url',
    url: 'https://www.youtube.com/watch?v=abc',
    source: 'youtube',
  });
  assert.deepEqual(classifyQuery('https://open.spotify.com/track/x'), {
    kind: 'url',
    url: 'https://open.spotify.com/track/x',
    source: 'spotify',
  });
  assert.deepEqual(classifyQuery('https://music.apple.com/tr/album/x/1'), {
    kind: 'url',
    url: 'https://music.apple.com/tr/album/x/1',
    source: 'apple',
  });
  assert.deepEqual(classifyQuery('https://www.deezer.com/track/1'), {
    kind: 'url',
    url: 'https://www.deezer.com/track/1',
    source: 'deezer',
  });
  assert.deepEqual(classifyQuery('https://soundcloud.com/a/b'), {
    kind: 'url',
    url: 'https://soundcloud.com/a/b',
    source: 'soundcloud',
  });
  assert.deepEqual(classifyQuery('https://example.com/a.flac'), {
    kind: 'url',
    url: 'https://example.com/a.flac',
    source: 'http',
  });
  assert.deepEqual(classifyQuery('  HTTPS://EXAMPLE.COM/a.flac  '), {
    kind: 'url',
    url: 'HTTPS://EXAMPLE.COM/a.flac',
    source: 'http',
  });
});

test('classifyQuery: arama metni', () => {
  assert.deepEqual(classifyQuery('lofi hip hop'), { kind: 'search', query: 'lofi hip hop' });
  assert.deepEqual(classifyQuery('  lofi hip hop  '), { kind: 'search', query: 'lofi hip hop' });
  assert.deepEqual(classifyQuery('lofi: night'), { kind: 'search', query: 'lofi: night' });
  assert.deepEqual(classifyQuery('example.com/a.flac'), {
    kind: 'search',
    query: 'example.com/a.flac',
  });
});

test('classifyQuery: boş girdi', () => {
  assert.deepEqual(classifyQuery(''), { kind: 'invalid', reason: 'empty' });
  assert.deepEqual(classifyQuery('   '), { kind: 'invalid', reason: 'empty' });
  assert.deepEqual(classifyQuery(null), { kind: 'invalid', reason: 'empty' });
  assert.deepEqual(classifyQuery(undefined), { kind: 'invalid', reason: 'empty' });
});

test('classifyQuery: yalnızca https scheme kabul edilir', () => {
  for (const input of [
    'http://127.0.0.1/x',
    'http://2130706433/x',
    'http://0x7f000001/x',
    'http://127.1/x',
    'http://localhost/x',
    'http://example.com/x',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'data:text/plain,x',
    'ftp://example.com/a.mp3',
    'ssh://example.com/x',
  ]) {
    assert.deepEqual(classifyQuery(input), { kind: 'invalid', reason: 'scheme' }, input);
  }
});

test('classifyQuery: hatalı https URL', () => {
  assert.deepEqual(classifyQuery('https://'), { kind: 'invalid', reason: 'invalid_url' });
  assert.deepEqual(classifyQuery('https://exa mple.com/x'), {
    kind: 'invalid',
    reason: 'invalid_url',
  });
});

test('classifyQuery: literal private/loopback/CGNAT/link-local hostlar reddedilir', () => {
  for (const input of [
    'https://127.0.0.1/x',
    'https://127.255.255.254/x',
    'https://2130706433/x',
    'https://0x7f000001/x',
    'https://127.1/x',
    'https://localhost/x',
    'https://localhost./x',
    'https://LOCALHOST/x',
    'https://sub.localhost/x',
    'https://printer.local/x',
    'https://0.0.0.0/x',
    'https://10.0.0.5/a',
    'https://172.16.0.1/x',
    'https://172.31.255.255/x',
    'https://192.168.1.1/x',
    'https://169.254.169.254/latest',
    'https://100.64.0.1/x',
    'https://[::]/x',
    'https://[::1]/x',
    'https://[fc00::1]/x',
    'https://[fd12:3456::1]/x',
    'https://[fe80::1]/x',
    'https://[febf::1]/x',
    'https://[::ffff:192.168.1.2]/x',
    'https://[0:0:0:0:0:ffff:192.168.1.2]/x',
  ]) {
    assert.deepEqual(classifyQuery(input), { kind: 'invalid', reason: 'private_host' }, input);
  }
});

test('classifyQuery: sınırda public IP ve alan adları kabul edilir', () => {
  for (const [input, source] of [
    ['https://172.32.0.1/x', 'http'],
    ['https://100.128.0.1/x', 'http'],
    ['https://8.8.8.8/x', 'http'],
    ['https://example.com./x', 'http'],
    ['https://[2001:4860:4860::8888]/x', 'http'],
    ['https://[::ffff:8.8.8.8]/x', 'http'],
    ['https://youtu.be/abc', 'youtube'],
    ['https://music.youtube.com/watch?v=abc', 'youtube'],
    ['https://evilyoutube.com/watch?v=abc', 'http'],
  ]) {
    assert.deepEqual(classifyQuery(input), { kind: 'url', url: input, source }, input);
  }
});

test('octal IPv4 gösterimleri özel adres olarak reddedilir', async () => {
  const inputs = ['https://0177.0.0.1/x', 'https://0177.0.0.1', 'https://0177.0.0.2/a'];
  for (const input of inputs) {
    assert.deepEqual(classifyQuery(input), { kind: 'invalid', reason: 'private_host' }, input);
  }
  let calls = 0;
  const lookup = async () => {
    calls += 1;
    return [{ address: '93.184.216.34', family: 4 }];
  };
  for (const input of inputs) {
    assert.deepEqual(
      await verifyPublicUrl(input, { lookup }),
      { ok: false, reason: 'private_host' },
      input,
    );
  }
  assert.equal(calls, 0);
});

test('detectSource: sonek eşlemesi sınır kontrolüyle çalışır', () => {
  assert.equal(detectSource('https://youtube.com/watch?v=a'), 'youtube');
  assert.equal(detectSource('https://www.youtube.com/watch?v=a'), 'youtube');
  assert.equal(detectSource('https://music.youtube.com/watch?v=a'), 'youtube');
  assert.equal(detectSource('https://youtu.be/a'), 'youtube');
  assert.equal(detectSource('https://notyoutube.com/a'), 'http');
  assert.equal(detectSource('https://evilyoutube.com/a'), 'http');
  assert.equal(detectSource('https://open.spotify.com/track/a'), 'spotify');
  assert.equal(detectSource('https://spotify.com/a'), 'spotify');
  assert.equal(detectSource('https://notspotify.com/a'), 'http');
  assert.equal(detectSource('https://music.apple.com/a'), 'apple');
  assert.equal(detectSource('https://www.deezer.com/a'), 'deezer');
  assert.equal(detectSource('https://soundcloud.com/a/b'), 'soundcloud');
  assert.equal(detectSource('https://example.com/a.flac'), 'http');
  assert.equal(detectSource(new URL('https://youtu.be/abc')), 'youtube');
  assert.equal(detectSource('https://example.com./a.flac'), 'http');
  assert.equal(detectSource('not a url'), 'http');
});

test('isPrivateAddress: IPv4 aralıkları', () => {
  for (const addr of [
    '0.0.0.0',
    '0.255.255.255',
    '10.0.0.1',
    '10.255.255.255',
    '100.64.0.1',
    '100.127.255.255',
    '127.0.0.1',
    '127.255.255.254',
    '169.254.0.1',
    '169.254.169.254',
    '172.16.0.1',
    '172.31.255.255',
    '192.0.0.1',
    '192.0.2.1',
    '192.168.0.1',
    '192.168.255.255',
    '198.18.0.1',
    '198.19.255.255',
    '198.51.100.1',
    '203.0.113.1',
    '224.0.0.1',
    '239.255.255.255',
    '240.0.0.1',
    '255.255.255.255',
  ]) {
    assert.equal(isPrivateAddress(addr), true, addr);
  }
  for (const addr of [
    '1.1.1.1',
    '8.8.8.8',
    '93.184.216.34',
    '100.63.255.255',
    '100.128.0.0',
    '172.15.255.255',
    '172.32.0.0',
    '192.0.1.1',
    '198.17.255.255',
    '198.20.0.0',
    '223.255.255.255',
  ]) {
    assert.equal(isPrivateAddress(addr), false, addr);
  }
});

test('isPrivateAddress: IPv6 aralıkları ve IPv4-mapped', () => {
  for (const addr of [
    '::',
    '::1',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    'febf::1',
    'ff00::1',
    'ff02::1',
    'fec0::1',
    '2001:db8::1',
    '2002::1',
    '64:ff9b::1',
    '::ffff:192.168.1.2',
    '::ffff:c0a8:102',
    '::ffff:127.0.0.1',
    '::127.0.0.1',
    'fe80::1%eth0',
  ]) {
    assert.equal(isPrivateAddress(addr), true, addr);
  }
  for (const addr of [
    '2001:4860:4860::8888',
    '2606:4700:4700::1111',
    '::ffff:8.8.8.8',
    '::ffff:808:808',
  ]) {
    assert.equal(isPrivateAddress(addr), false, addr);
  }
  assert.equal(isPrivateAddress('not-an-ip'), false);
});

test('verifyPublicUrl: scheme/private literal reddi lookup çağırmaz', async () => {
  let calls = 0;
  const lookup = async () => {
    calls++;
    return [{ address: '93.184.216.34', family: 4 }];
  };

  assert.deepEqual(await verifyPublicUrl('http://example.com/a.flac', { lookup }), {
    ok: false,
    reason: 'scheme',
  });
  assert.deepEqual(await verifyPublicUrl('file:///etc/passwd', { lookup }), {
    ok: false,
    reason: 'scheme',
  });
  assert.deepEqual(await verifyPublicUrl('https://127.0.0.1/x', { lookup }), {
    ok: false,
    reason: 'private_host',
  });
  assert.deepEqual(await verifyPublicUrl('https://[::ffff:192.168.1.2]/x', { lookup }), {
    ok: false,
    reason: 'private_host',
  });
  assert.deepEqual(await verifyPublicUrl('https://', { lookup }), {
    ok: false,
    reason: 'invalid_url',
  });
  assert.deepEqual(await verifyPublicUrl('lofi hip hop', { lookup }), {
    ok: false,
    reason: 'invalid_url',
  });
  assert.equal(calls, 0);
});

test('verifyPublicUrl: public literal IP DNS olmadan kabul edilir', async () => {
  for (const input of [
    'https://8.8.8.8/x',
    'https://93.184.216.34/a.flac',
    'https://[::ffff:8.8.8.8]/x',
    'https://[2001:4860:4860::8888]/x',
  ]) {
    let calls = 0;
    const lookup = async () => {
      calls++;
      return [{ address: '127.0.0.1', family: 4 }];
    };
    assert.deepEqual(await verifyPublicUrl(input, { lookup }), { ok: true }, input);
    assert.equal(calls, 0, input);
  }
});

test('verifyPublicUrl: public DNS sonucu kabul edilir (string ve object desteklenir)', async () => {
  const seen = [];
  const lookup = async (hostname, options) => {
    seen.push([hostname, options]);
    return [{ address: '93.184.216.34', family: 4 }];
  };
  assert.deepEqual(await verifyPublicUrl('https://example.com/a.flac', { lookup }), { ok: true });
  assert.deepEqual(seen, [['example.com', { all: true, verbatim: true }]]);

  const stringLookup = async () => ['93.184.216.34', '2606:4700:4700::1111'];
  assert.deepEqual(await verifyPublicUrl('https://example.com/a.flac', { lookup: stringLookup }), {
    ok: true,
  });
});

test('verifyPublicUrl: private, karışık veya boş DNS sonucu reddedilir', async () => {
  const cases = [
    [{ address: '10.1.2.3', family: 4 }],
    [{ address: 'fe80::1', family: 6 }],
    ['127.0.0.1'],
    [{ address: '::ffff:192.168.1.2', family: 6 }],
    [
      { address: '93.184.216.34', family: 4 },
      { address: '10.0.0.5', family: 4 },
    ],
    ['93.184.216.34', 'fe80::1'],
    [],
  ];
  for (const result of cases) {
    const lookup = async () => result;
    assert.deepEqual(
      await verifyPublicUrl('https://example.com/a.flac', { lookup }),
      { ok: false, reason: 'private_host' },
      JSON.stringify(result),
    );
  }
});

test('verifyPublicUrl: lookup reject ve senkron throw dns_error döner', async () => {
  const rejecting = async () => {
    throw new Error('ENOTFOUND');
  };
  assert.deepEqual(await verifyPublicUrl('https://example.com/a.flac', { lookup: rejecting }), {
    ok: false,
    reason: 'dns_error',
  });

  const throwing = () => {
    throw new Error('boom');
  };
  assert.deepEqual(await verifyPublicUrl('https://example.com/a.flac', { lookup: throwing }), {
    ok: false,
    reason: 'dns_error',
  });
});

test('verifyPublicUrl: hiç dönmeyen lookup timeout ile dns_error döner', async () => {
  let calls = 0;
  const lookup = () => {
    calls++;
    return new Promise(() => {});
  };
  const started = Date.now();
  const result = await verifyPublicUrl('https://example.com/a.flac', { lookup, timeoutMs: 20 });
  assert.deepEqual(result, { ok: false, reason: 'dns_error' });
  assert.equal(calls, 1);
  assert.ok(Date.now() - started < 2000);
});

test('verifyPublicUrl: timeout sonrası geç reject unhandled rejection üretmez', async () => {
  const unhandled = [];
  const onUnhandled = (reason) => {
    unhandled.push(reason);
  };
  process.on('unhandledRejection', onUnhandled);
  try {
    const lookup = () => {
      return new Promise((_, reject) => {
        const timer = setTimeout(() => reject(new Error('late dns failure')), 40);
        timer.unref?.();
      });
    };
    const result = await verifyPublicUrl('https://example.com/a.flac', { lookup, timeoutMs: 20 });
    assert.deepEqual(result, { ok: false, reason: 'dns_error' });
    await new Promise((resolve) => {
      setTimeout(resolve, 80);
    });
    assert.deepEqual(unhandled, []);
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});
