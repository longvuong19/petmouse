// Windows can send "lock-screen" after "resume", or never send "unlock-screen".
// With check on, ask for the real state instead of trusting the last event.
module.exports = function watchPower(monitor, { away, back, check }) {
  let timer = null;
  const locked = () => check && monitor.getSystemIdleState(60) === "locked";
  function leave() {
    away();
    if (check) timer ??= setInterval(retry, 1000);
  }
  function retry() {
    if (locked()) return;
    clearInterval(timer);
    timer = null;
    back();
  }
  for (const event of ["lock-screen", "suspend"]) monitor.on(event, leave);
  for (const event of ["unlock-screen", "resume"])
    monitor.on(event, () => (locked() ? leave() : retry()));
};
