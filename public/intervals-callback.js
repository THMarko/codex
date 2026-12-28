(async () => {
  const params = new URL(location.href).searchParams;
  history.replaceState(null, '', location.pathname);
  let result = 'unavailable';
  try {
    const response = await fetch(location.pathname, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forth-Account-Version': '2' },
      body: JSON.stringify({ code: params.get('code'), state: params.get('state'), denied: params.has('error') }),
      cache: 'no-store',
    });
    if (response.ok) {
      const reply = await response.json();
      if (['connected', 'declined'].includes(reply.result)) result = reply.result;
    }
  } catch {
    // FORTH settings displays the failure and allows a new connection attempt.
  }
  location.replace('/settings?section=integrations&intervals=' + result);
})();
