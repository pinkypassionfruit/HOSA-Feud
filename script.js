(() => {
  "use strict";

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const STORAGE_KEY = "hosa-feud-v1";
  const initialState = {
    teams: [{ name: "Team Alpha", players: 5 }, { name: "Team Bravo", players: 5 }],
    questions: [],
    rounds: 3,
    timerEnabled: false,
    timerSeconds: 30,
    fastMoneyEnabled: true
  };
  let settings = loadSettings();
  let game = null;
  let editingQuestionId = null;
  let confirmAction = null;
  let timerInterval = null;
  let toastTimeout = null;
  let audioContext = null;

  function loadSettings() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (saved && Array.isArray(saved.teams) && Array.isArray(saved.questions)) {
        return { ...initialState, ...saved };
      }
    } catch (error) {
      console.warn("Could not load saved HOSA Feud settings.", error);
    }
    return structuredClone(initialState);
  }
  function persist() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(settings)); }
    catch (error) { console.warn("Could not save HOSA Feud settings.", error); }
  }
  function safeText(value) { return String(value ?? ""); }
  function escapeHtml(value) {
    return safeText(value).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
  }
  function makeId() { return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`; }
  function showToast(message) {
    const toast = $("#toast");
    toast.textContent = message;
    toast.classList.add("show");
    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => toast.classList.remove("show"), 2300);
  }
  function setScreen(screenId) {
    ["setupScreen", "gameScreen", "resultsScreen"].forEach(id => $(`#${id}`).classList.toggle("hidden", id !== screenId));
    $("#headerStatus").textContent = screenId === "gameScreen" ? "MATCH IN PROGRESS" : screenId === "resultsScreen" ? "MATCH COMPLETE" : "SYSTEM READY";
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  function renderSetup() {
    $("#teamCount").value = settings.teams.length;
    $("#roundCount").value = settings.rounds;
    $("#timerEnabled").checked = settings.timerEnabled;
    $("#timerSeconds").value = settings.timerSeconds;
    $("#timerSeconds").disabled = !settings.timerEnabled;
    $("#fastMoneyEnabled").checked = settings.fastMoneyEnabled;
    $("#teamRosterHint").textContent = `${settings.teams.length} teams`;
    $("#teamFields").innerHTML = settings.teams.map((team, index) => `
      <div class="team-field">
        <span class="team-index">0${index + 1}</span>
        <input aria-label="Team ${index + 1} name" data-team-name="${index}" maxlength="24" value="${escapeHtml(team.name)}" placeholder="Team ${index + 1}">
        <label for="players-${index}">PLAYERS</label>
        <input id="players-${index}" class="team-player-count" aria-label="Players on team ${index + 1}" data-team-players="${index}" type="number" min="1" max="20" value="${team.players}">
      </div>`).join("");
    $("#questionCountLabel").textContent = `${settings.questions.length} QUESTION${settings.questions.length === 1 ? "" : "S"} SAVED`;
    $("#questionList").innerHTML = settings.questions.length ? settings.questions.map((question, index) => `
      <article class="question-row">
        <span class="question-number">${String(index + 1).padStart(2, "0")}</span>
        <div><div class="question-row-title">${escapeHtml(question.prompt)}</div><div class="question-row-meta">${question.answers.length} ANSWERS · ${question.answers.reduce((sum, item) => sum + item.points, 0)} TOTAL PTS</div></div>
        <div class="question-row-actions">
          <button type="button" class="mini-action" data-question-action="preview" data-id="${question.id}" aria-label="Preview question ${index + 1}">◉</button>
          <button type="button" class="mini-action" data-question-action="edit" data-id="${question.id}" aria-label="Edit question ${index + 1}">✎</button>
          <button type="button" class="mini-action delete" data-question-action="delete" data-id="${question.id}" aria-label="Delete question ${index + 1}">×</button>
        </div>
      </article>`).join("") : `<div class="question-empty"><div><b>Your question bank is empty</b>Add a question to build your first answer board.</div></div>`;
  }
  function normalizeTeamValues() {
    $$("#teamFields [data-team-name]").forEach(input => { settings.teams[Number(input.dataset.teamName)].name = input.value.trim() || `Team ${Number(input.dataset.teamName) + 1}`; });
    $$("#teamFields [data-team-players]").forEach(input => { settings.teams[Number(input.dataset.teamPlayers)].players = clamp(Number(input.value) || 1, 1, 20); });
    persist();
  }
  function clamp(number, min, max) { return Math.min(max, Math.max(min, number)); }
  function updateTeamCount() {
    const nextCount = clamp(Number($("#teamCount").value) || 2, 2, 8);
    $("#teamCount").value = nextCount;
    normalizeTeamValues();
    while (settings.teams.length < nextCount) settings.teams.push({ name: `Team ${settings.teams.length + 1}`, players: 5 });
    settings.teams = settings.teams.slice(0, nextCount);
    renderSetup();
    persist();
  }
  function addAnswerRow(answer = { text: "", points: 0 }) {
    const row = document.createElement("div");
    row.className = "answer-edit-row";
    row.innerHTML = `<span class="answer-position"></span><input class="answer-text" maxlength="60" required placeholder="Answer" aria-label="Answer text"><input class="points" type="number" min="0" max="999" required aria-label="Answer points"><span class="move-buttons"><button type="button" class="mini-action move-up" aria-label="Move answer up">↑</button><button type="button" class="mini-action move-down" aria-label="Move answer down">↓</button></span><button type="button" class="remove-answer" aria-label="Remove answer">×</button>`;
    $(".answer-text", row).value = answer.text || "";
    $(".points", row).value = answer.points ?? 0;
    $("#answerEditorRows").append(row);
    updateAnswerRowPositions();
  }
  function updateAnswerRowPositions() {
    $$(".answer-edit-row").forEach((row, index, rows) => {
      $(".answer-position", row).textContent = String(index + 1).padStart(2, "0");
      $(".move-up", row).disabled = index === 0;
      $(".move-down", row).disabled = index === rows.length - 1;
    });
  }
  function openQuestionEditor(question = null) {
    editingQuestionId = question?.id ?? null;
    $("#questionDialogTitle").textContent = question ? "Edit question" : "Add question";
    $("#questionPrompt").value = question?.prompt ?? "";
    $("#answerEditorRows").innerHTML = "";
    (question?.answers?.length ? question.answers : [{ text: "", points: 0 }, { text: "", points: 0 }, { text: "", points: 0 }]).forEach(addAnswerRow);
    $("#questionDialog").showModal();
    $("#questionPrompt").focus();
  }
  function saveQuestion(event) {
    event.preventDefault();
    const prompt = $("#questionPrompt").value.trim();
    const answers = $$(".answer-edit-row").map(row => ({
      text: $(".answer-text", row).value.trim(),
      points: clamp(Number($(".points", row).value) || 0, 0, 999)
    }));
    if (!prompt) return showToast("Enter a question prompt.");
    if (!answers.length || answers.some(answer => !answer.text)) return showToast("Complete every answer or remove the empty row.");
    if (new Set(answers.map(answer => answer.text.toLowerCase())).size !== answers.length) return showToast("Each answer must be unique.");
    if (editingQuestionId) {
      const current = settings.questions.find(question => question.id === editingQuestionId);
      if (current) Object.assign(current, { prompt, answers });
    } else settings.questions.push({ id: makeId(), prompt, answers });
    persist();
    renderSetup();
    $("#questionDialog").close();
    showToast(editingQuestionId ? "Question updated." : "Question added.");
    editingQuestionId = null;
  }
  function askConfirm(title, message, action, confirmText = "CONFIRM") {
    $("#confirmTitle").textContent = title;
    $("#confirmMessage").textContent = message;
    $("#confirmAccept").textContent = confirmText;
    confirmAction = action;
    $("#confirmDialog").showModal();
  }
  function pickRoundPair(index) {
    const count = settings.teams.length;
    return [index % count, (index + 1) % count];
  }
  function makeRound(index) {
    const [teamA, teamB] = pickRoundPair(index);
    return { questionId: settings.questions[index].id, teamA, teamB, controlTeam: null, strikes: 0, revealed: settings.questions[index].answers.map(() => false), bank: 0, phase: "faceoff", awardedTeam: null, timerLeft: settings.timerSeconds };
  }
  function beginGame() {
    normalizeTeamValues();
    const requestedRounds = clamp(Number($("#roundCount").value) || 1, 1, 20);
    settings.rounds = requestedRounds;
    settings.timerEnabled = $("#timerEnabled").checked;
    settings.timerSeconds = clamp(Number($("#timerSeconds").value) || 30, 10, 600);
    settings.fastMoneyEnabled = $("#fastMoneyEnabled").checked;
    if (settings.questions.length < requestedRounds) return showToast(`Add at least ${requestedRounds} question${requestedRounds === 1 ? "" : "s"} for your selected rounds.`);
    persist();
    game = { rounds: Array.from({ length: requestedRounds }, (_, index) => makeRound(index)), current: 0, paused: false, manualAdjustments: settings.teams.map(() => 0), fastMoney: null };
    startTimer();
    setScreen("gameScreen");
    renderGame();
  }
  function currentRound() { return game?.rounds[game.current]; }
  function currentQuestion() {
    const round = currentRound();
    return round && settings.questions.find(question => question.id === round.questionId);
  }
  function teamName(index) { return settings.teams[index]?.name || `Team ${index + 1}`; }
  function pairTeams(round = currentRound()) { return round ? [...new Set([round.teamA, round.teamB])] : []; }
  function roundScores() {
    return settings.teams.map((_, teamIndex) => {
      const earned = game.rounds.reduce((sum, round) => sum + (round.awardedTeam === teamIndex ? round.bank : 0), 0);
      const bonus = game.fastMoney?.awarded && game.fastMoney.team === teamIndex ? game.fastMoney.points : 0;
      return earned + (game.manualAdjustments[teamIndex] || 0) + bonus;
    });
  }
  function renderGame() {
    if (!game) return;
    const round = currentRound();
    if (!round) return showResults();
    const question = currentQuestion();
    if (!question) return showToast("The current question is missing.");
    $("#gameTitle").textContent = `Round ${String(game.current + 1).padStart(2, "0")} / ${String(game.rounds.length).padStart(2, "0")}`;
    $("#questionOrdinal").textContent = String(game.current + 1).padStart(2, "0");
    $("#currentQuestion").textContent = question.prompt;
    $("#bankReadout").innerHTML = `ROUND BANK <b>${round.bank}</b>`;
    $("#answerProgress").textContent = `${round.revealed.filter(Boolean).length} / ${round.revealed.length} REVEALED`;
    $("#answerBoard").innerHTML = question.answers.map((answer, index) => `
      <button type="button" class="answer-tile ${round.revealed[index] ? "revealed" : ""}" data-reveal="${index}" ${round.revealed[index] || round.controlTeam === null || round.phase === "complete" || game.paused ? "disabled" : ""}>
        <span class="tile-number">${String(index + 1).padStart(2, "0")}</span>
        ${round.revealed[index] ? `<span class="tile-answer">${escapeHtml(answer.text)}</span><span class="tile-points">${answer.points}</span>` : `<span class="tile-hidden">••••••</span>`}
      </button>`).join("");
    const faceoff = round.phase === "faceoff";
    $("#faceoffPrompt").classList.toggle("hidden", !faceoff);
    $("#faceoffButtons").innerHTML = pairTeams(round).map(index => `<button type="button" class="button" data-control-team="${index}">${escapeHtml(teamName(index))}</button>`).join("");
    $("#roundStatus").textContent = round.phase === "faceoff" ? "FACE-OFF" : round.phase === "steal" ? "STEAL ATTEMPT" : round.phase === "complete" ? "ROUND COMPLETE" : "IN PLAY";
    $("#turnTeam").textContent = round.controlTeam === null ? "Waiting for face-off" : teamName(round.phase === "steal" ? getStealTeam(round) : round.controlTeam);
    $("#turnHint").textContent = round.phase === "faceoff" ? "Select a team to begin the round" : round.phase === "steal" ? "One chance to steal the round bank" : round.phase === "complete" ? `Points awarded to ${teamName(round.awardedTeam)}` : "Choose an answer or add a strike";
    $("#strikeText").textContent = `${round.strikes} OF 3`;
    $("#strikeMarks").innerHTML = [0, 1, 2].map(index => `<span class="strike-mark ${index < round.strikes ? "active" : ""}">${index < round.strikes ? "×" : "·"}</span>`).join("");
    const scores = roundScores();
    $("#scoreTeams").innerHTML = settings.teams.map((team, index) => `
      <div class="score-team ${round.controlTeam === index ? "active" : ""}">
        <span class="score-team-name">${escapeHtml(team.name)}</span><span class="score-team-total">${scores[index]}</span>
        <span class="score-team-sub">${team.players} PLAYERS${pairTeams(round).includes(index) ? " · PLAYING" : ""}</span>
        <span class="team-score-adjust"><button type="button" data-adjust-score="${index}" data-delta="-10" aria-label="Subtract 10 points from ${escapeHtml(team.name)}">−</button><button type="button" data-adjust-score="${index}" data-delta="10" aria-label="Add 10 points to ${escapeHtml(team.name)}">+</button></span>
      </div>`).join("");
    $("#nextRoundBtn").textContent = game.current === game.rounds.length - 1 ? "FINISH GAME →" : "NEXT ROUND →";
    $("#nextRoundBtn").disabled = round.phase !== "complete";
    $("#previousRoundBtn").disabled = game.current === 0;
    $("#strikeBtn").disabled = round.controlTeam === null || round.phase === "complete" || game.paused;
    $("#removeStrikeBtn").disabled = !round.strikes || round.phase === "complete" || game.paused;
    $("#revealAllBtn").disabled = round.controlTeam === null || round.phase === "complete" || game.paused;
    $("#pauseBtn").textContent = game.paused ? "▶  RESUME" : "Ⅱ  PAUSE";
    $("#timerReadout").classList.toggle("hidden", !settings.timerEnabled);
    $("#timerValue").textContent = round.timerLeft;
    $("#timerReadout").classList.toggle("urgent", round.timerLeft <= 5);
    const overlay = $("#pauseOverlay");
    if (overlay) overlay.remove();
    if (game.paused) {
      const pause = document.createElement("div");
      pause.id = "pauseOverlay";
      pause.className = "paused-overlay";
      pause.innerHTML = `<div class="paused-card"><span>HOST CONTROL</span><h2>Game paused</h2><button type="button" class="button button-primary" id="overlayResumeBtn">RESUME GAME</button></div>`;
      document.body.append(pause);
      $("#overlayResumeBtn").addEventListener("click", togglePause);
    }
  }
  function getStealTeam(round = currentRound()) {
    return pairTeams(round).find(index => index !== round.controlTeam);
  }
  function chooseControl(teamIndex) {
    const round = currentRound();
    if (!round || round.phase !== "faceoff") return;
    round.controlTeam = teamIndex;
    round.timerLeft = settings.timerSeconds;
    renderGame();
    showToast(`${teamName(teamIndex)} wins the face-off and takes control.`);
  }
  function revealAnswer(index) {
    const round = currentRound();
    const question = currentQuestion();
    if (!round || !question || round.controlTeam === null || round.phase === "complete" || round.revealed[index] || game.paused) return;
    round.revealed[index] = true;
    round.bank += question.answers[index].points;
    playTone("correct");
    if (round.phase === "steal") {
      completeRound(getStealTeam(round), "steal");
      showToast(`${teamName(round.awardedTeam)} steals ${round.bank} points!`);
    } else if (round.revealed.every(Boolean)) {
      completeRound(round.controlTeam, "clear");
      showToast("All answers revealed. Round complete!");
    } else resetTimer();
    renderGame();
  }
  function addStrike() {
    const round = currentRound();
    if (!round || round.controlTeam === null || round.phase === "complete" || game.paused) return;
    playTone("wrong");
    if (round.phase === "steal") {
      completeRound(round.controlTeam, "failed-steal");
      showToast(`Steal missed. ${teamName(round.controlTeam)} keeps the round bank.`);
    } else {
      round.strikes = Math.min(3, round.strikes + 1);
      if (round.strikes === 3) {
        round.phase = "steal";
        round.timerLeft = settings.timerSeconds;
        showToast(`${teamName(getStealTeam(round))} gets one chance to steal.`);
      } else {
        round.timerLeft = settings.timerSeconds;
        showToast(`Strike ${round.strikes} of 3.`);
      }
    }
    renderGame();
  }
  function removeStrike() {
    const round = currentRound();
    if (!round || round.strikes === 0 || round.phase === "complete" || game.paused) return;
    if (round.phase === "steal") round.phase = "playing";
    round.strikes--;
    renderGame();
    showToast("One strike removed.");
  }
  function completeRound(teamIndex, reason) {
    const round = currentRound();
    if (round.phase === "complete") return;
    round.phase = "complete";
    round.awardedTeam = teamIndex;
    round.completionReason = reason;
    clearInterval(timerInterval);
    playTone("finish");
  }
  function revealAll() {
    const round = currentRound();
    const question = currentQuestion();
    if (!round || !question || round.phase === "complete" || round.controlTeam === null) return;
    question.answers.forEach((answer, index) => {
      if (!round.revealed[index]) {
        round.revealed[index] = true;
        round.bank += answer.points;
      }
    });
    completeRound(round.controlTeam, "host-reveal");
    renderGame();
    showToast("All answers revealed.");
  }
  function startTimer() {
    clearInterval(timerInterval);
    if (!game || !settings.timerEnabled || game.paused) return;
    timerInterval = setInterval(() => {
      const round = currentRound();
      if (!round || round.controlTeam === null || round.phase === "complete" || game.paused) return;
      if (round.timerLeft > 0) round.timerLeft--;
      if (round.timerLeft === 0) addStrike();
      else renderGame();
    }, 1000);
  }
  function resetTimer() { if (settings.timerEnabled) currentRound().timerLeft = settings.timerSeconds; }
  function togglePause() {
    if (!game) return;
    game.paused = !game.paused;
    if (game.paused) clearInterval(timerInterval); else startTimer();
    renderGame();
  }
  function nextRound() {
    if (currentRound().phase !== "complete") return;
    if (game.current + 1 >= game.rounds.length) return showResults();
    game.current++;
    startTimer();
    renderGame();
  }
  function resetRound() {
    const index = game.current;
    game.rounds[index] = makeRound(index);
    startTimer();
    renderGame();
    showToast("Round reset.");
  }
  function resetGame() {
    clearInterval(timerInterval);
    game = null;
    renderSetup();
    setScreen("setupScreen");
  }
  function adjustScore(teamIndex, delta) {
    const scores = roundScores();
    if (scores[teamIndex] + delta < 0) return showToast("Scores cannot go below zero.");
    game.manualAdjustments[teamIndex] += delta;
    renderGame();
    showToast(`${teamName(teamIndex)} score adjusted by ${delta > 0 ? "+" : ""}${delta}.`);
  }
  function manualAdjustScore() {
    const teamOptions = settings.teams.map((team, index) => `${index + 1}: ${team.name}`).join("\n");
    const teamInput = window.prompt(`Choose a team number:\n${teamOptions}`);
    if (teamInput === null) return;
    const teamIndex = Number(teamInput) - 1;
    if (!Number.isInteger(teamIndex) || teamIndex < 0 || teamIndex >= settings.teams.length) return showToast("Enter a valid team number.");
    const amountInput = window.prompt(`Enter points to add (positive) or subtract (negative) for ${teamName(teamIndex)}:`, "10");
    if (amountInput === null) return;
    const amount = Number(amountInput);
    if (!Number.isFinite(amount) || !Number.isInteger(amount)) return showToast("Enter a whole number of points.");
    if (amount === 0) return;
    const scores = roundScores();
    const target = scores[teamIndex] + amount;
    if (target < 0) return showToast("Score cannot go below zero.");
    game.manualAdjustments[teamIndex] += amount;
    renderGame();
    showToast("Score adjustment applied.");
  }
  function previousRound() {
    if (!game || game.current === 0) return showToast("This is the first round.");
    game.current--;
    startTimer();
    renderGame();
  }
  function showResults() {
    clearInterval(timerInterval);
    const scores = roundScores();
    const max = Math.max(...scores);
    const winners = settings.teams.filter((_, index) => scores[index] === max);
    $("#winnerTitle").textContent = winners.length === 1 ? `${winners[0].name} takes the win.` : "A hard-fought tie.";
    $("#winnerSub").textContent = winners.length === 1 ? `Congratulations to the champions — ${max} points on the board.` : `The teams are tied at ${max} points each.`;
    $("#finalScores").innerHTML = settings.teams.map((team, index) => ({ team, score: scores[index], index })).sort((a, b) => b.score - a.score).map((entry, rank) => `
      <div class="final-score-row ${entry.score === max ? "winner" : ""}"><span class="final-rank">${String(rank + 1).padStart(2, "0")}</span><div><div class="final-team-name">${escapeHtml(entry.team.name)}${entry.score === max ? " · CHAMPION" : ""}</div><div class="final-team-players">${entry.team.players} PLAYERS</div></div><strong class="final-team-score">${entry.score}</strong></div>`).join("");
    $("#fastMoneyEntry").classList.toggle("hidden", !settings.fastMoneyEnabled);
    $("#fastMoneyScreen").classList.add("hidden");
    $("#fastMoneyComplete").classList.add("hidden");
    setScreen("resultsScreen");
  }
  function startFastMoney() {
    const winnerScore = roundScores();
    const winner = winnerScore.indexOf(Math.max(...winnerScore));
    const pool = game.rounds.map(round => settings.questions.find(question => question.id === round.questionId)).filter(Boolean);
    game.fastMoney = { team: winner, player: 1, question: 0, points: 0, pool, responses: [] };
    $("#fastMoneyEntry").classList.add("hidden");
    $("#fastMoneyScreen").classList.remove("hidden");
    $("#fastMoneyHeading").textContent = `${teamName(winner)} · Fast Money`;
    $("#fastMoneyComplete").classList.add("hidden");
    renderFastMoney();
    $("#fastMoneyScreen").scrollIntoView({ behavior: "smooth", block: "center" });
  }
  function renderFastMoney() {
    const fast = game.fastMoney;
    if (fast.player > 2) {
      $("#fastQuestionText").textContent = "Bonus round complete";
      $("#fastQuestionNumber").textContent = "✓";
      $("#fastMoneyStep").textContent = "COMPLETE";
      $("#fastMoneyComplete").classList.remove("hidden");
      $("#fastMoneyResult").textContent = `${teamName(fast.team)} scored ${fast.points} Fast Money points.`;
      $("#fastAnswerInput").disabled = $("#fastPointsInput").disabled = $("#submitFastAnswerBtn").disabled = $("#matchFastAnswerBtn").disabled = true;
      $("#fastMoneyFeedback").textContent = "Bonus points are included in the final score.";
      $("#finalScores").innerHTML = settings.teams.map((team, index) => ({ team, score: roundScores()[index], index })).sort((a, b) => b.score - a.score).map((entry, rank) => `
        <div class="final-score-row ${entry.index === fast.team ? "winner" : ""}"><span class="final-rank">${String(rank + 1).padStart(2, "0")}</span><div><div class="final-team-name">${escapeHtml(entry.team.name)}${entry.index === fast.team ? " · CHAMPION" : ""}</div><div class="final-team-players">${entry.team.players} PLAYERS</div></div><strong class="final-team-score">${entry.score}</strong></div>`).join("");
      return;
    }
    const question = fast.pool[fast.question % fast.pool.length];
    $("#fastMoneyStep").textContent = `PLAYER ${fast.player} / 2 · ${fast.question + 1} / 5`;
    $("#fastQuestionNumber").textContent = String(fast.question + 1).padStart(2, "0");
    $("#fastQuestionText").textContent = question.prompt;
    $("#fastAnswerInput").value = "";
    $("#fastPointsInput").value = "0";
    $("#fastMoneyFeedback").textContent = fast.player === 2 ? `Player 1 scored ${fast.responses.slice(0, 5).reduce((sum, response) => sum + response.points, 0)} points. Avoid repeating their answers for the bonus.` : "";
    $("#fastAnswerInput").disabled = $("#fastPointsInput").disabled = $("#submitFastAnswerBtn").disabled = $("#matchFastAnswerBtn").disabled = false;
    $("#fastAnswerInput").focus();
  }
  function matchFastAnswer() {
    const fast = game.fastMoney;
    const question = fast.pool[fast.question % fast.pool.length];
    const typed = $("#fastAnswerInput").value.trim().toLowerCase();
    const match = question.answers.find(answer => answer.text.trim().toLowerCase() === typed);
    if (!match) {
      $("#fastMoneyFeedback").textContent = typed ? "No exact board match. Enter points manually if needed." : "Type an answer first.";
      return;
    }
    $("#fastPointsInput").value = match.points;
    $("#fastMoneyFeedback").textContent = `Matched “${match.text}” for ${match.points} points.`;
  }
  function submitFastAnswer() {
    const fast = game.fastMoney;
    const points = clamp(Number($("#fastPointsInput").value) || 0, 0, 100);
    fast.responses.push({ answer: $("#fastAnswerInput").value.trim(), points });
    fast.points += points;
    fast.question++;
    if (fast.question >= 5) { fast.player++; fast.question = 0; }
    if (fast.player > 2) {
      const round = game.rounds[game.rounds.length - 1];
      fast.awarded = true;
      renderFastMoney();
      showResults();
      $("#fastMoneyScreen").classList.remove("hidden");
      $("#fastMoneyComplete").classList.remove("hidden");
      return;
    }
    renderFastMoney();
  }
  function playTone(type) {
    try {
      audioContext ||= new AudioContext();
      const notes = type === "correct" ? [540, 760] : type === "wrong" ? [195, 145] : [460, 620, 820];
      const now = audioContext.currentTime;
      notes.forEach((frequency, index) => {
        const oscillator = audioContext.createOscillator();
        const gain = audioContext.createGain();
        oscillator.type = "sine";
        oscillator.frequency.value = frequency;
        gain.gain.setValueAtTime(.0001, now + index * .09);
        gain.gain.exponentialRampToValueAtTime(.055, now + index * .09 + .025);
        gain.gain.exponentialRampToValueAtTime(.0001, now + index * .09 + .21);
        oscillator.connect(gain); gain.connect(audioContext.destination);
        oscillator.start(now + index * .09); oscillator.stop(now + index * .09 + .22);
      });
    } catch (error) { console.warn("Audio feedback is unavailable in this browser.", error); }
  }

  $("#teamCount").addEventListener("change", updateTeamCount);
  $("#teamCount").addEventListener("input", updateTeamCount);
  $("#roundCount").addEventListener("change", () => { settings.rounds = clamp(Number($("#roundCount").value) || 1, 1, 20); $("#roundCount").value = settings.rounds; persist(); });
  $$("[data-step]").forEach(button => button.addEventListener("click", () => {
    const input = button.dataset.step === "teams" ? $("#teamCount") : $("#roundCount");
    input.value = Number(input.value) + Number(button.dataset.delta);
    input.dispatchEvent(new Event("change"));
  }));
  $("#timerEnabled").addEventListener("change", () => { settings.timerEnabled = $("#timerEnabled").checked; $("#timerSeconds").disabled = !settings.timerEnabled; persist(); });
  $("#timerSeconds").addEventListener("change", () => { settings.timerSeconds = clamp(Number($("#timerSeconds").value) || 30, 10, 600); $("#timerSeconds").value = settings.timerSeconds; persist(); });
  $("#fastMoneyEnabled").addEventListener("change", () => { settings.fastMoneyEnabled = $("#fastMoneyEnabled").checked; persist(); });
  $("#teamFields").addEventListener("change", normalizeTeamValues);
  $("#teamFields").addEventListener("blur", normalizeTeamValues, true);
  $("#addQuestionBtn").addEventListener("click", () => openQuestionEditor());
  $("#questionList").addEventListener("click", event => {
    const button = event.target.closest("[data-question-action]");
    if (!button) return;
    const question = settings.questions.find(item => item.id === button.dataset.id);
    if (!question) return;
    if (button.dataset.questionAction === "edit") openQuestionEditor(question);
    if (button.dataset.questionAction === "preview") {
      const answers = question.answers.map(answer => `${answer.text} — ${answer.points} pts`).join("\n");
      window.alert(`${question.prompt}\n\n${answers}`);
    }
    if (button.dataset.questionAction === "delete") askConfirm("Delete this question?", "This question will be permanently removed from your saved question bank.", () => {
      settings.questions = settings.questions.filter(item => item.id !== question.id);
      persist(); renderSetup(); showToast("Question deleted.");
    }, "DELETE");
  });
  $("#questionForm").addEventListener("submit", saveQuestion);
  $("#addAnswerBtn").addEventListener("click", () => addAnswerRow());
  $("#answerEditorRows").addEventListener("click", event => {
    const row = event.target.closest(".answer-edit-row");
    if (!row) return;
    if (event.target.closest(".remove-answer")) {
      if ($$(".answer-edit-row").length <= 1) return showToast("A question needs at least one answer.");
      row.remove(); updateAnswerRowPositions();
    }
    if (event.target.closest(".move-up") && row.previousElementSibling) row.parentNode.insertBefore(row, row.previousElementSibling);
    if (event.target.closest(".move-down") && row.nextElementSibling) row.parentNode.insertBefore(row.nextElementSibling, row);
    updateAnswerRowPositions();
  });
  $("#closeQuestionDialog").addEventListener("click", () => $("#questionDialog").close());
  $("#cancelQuestionBtn").addEventListener("click", () => $("#questionDialog").close());
  $("#startGameBtn").addEventListener("click", beginGame);
  $("#faceoffButtons").addEventListener("click", event => {
    const button = event.target.closest("[data-control-team]");
    if (button) chooseControl(Number(button.dataset.controlTeam));
  });
  $("#answerBoard").addEventListener("click", event => {
    const button = event.target.closest("[data-reveal]");
    if (button) revealAnswer(Number(button.dataset.reveal));
  });
  $("#scoreTeams").addEventListener("click", event => {
    const button = event.target.closest("[data-adjust-score]");
    if (button) adjustScore(Number(button.dataset.adjustScore), Number(button.dataset.delta));
  });
  $("#strikeBtn").addEventListener("click", addStrike);
  $("#removeStrikeBtn").addEventListener("click", removeStrike);
  $("#revealAllBtn").addEventListener("click", revealAll);
  $("#pauseBtn").addEventListener("click", togglePause);
  $("#nextRoundBtn").addEventListener("click", nextRound);
  $("#resetRoundBtn").addEventListener("click", () => askConfirm("Reset this round?", "Revealed answers, strikes, and this round's points will be cleared.", resetRound, "RESET ROUND"));
  $("#resetGameBtn").addEventListener("click", () => askConfirm("Reset the game?", "All current round progress will be lost. Your teams and question bank will be kept.", resetGame, "RESET GAME"));
  $("#previousRoundBtn").addEventListener("click", previousRound);
  $("#adjustScoreBtn").addEventListener("click", manualAdjustScore);
  $("#confirmCancel").addEventListener("click", () => $("#confirmDialog").close());
  $("#confirmAccept").addEventListener("click", () => {
    const action = confirmAction;
    confirmAction = null;
    $("#confirmDialog").close();
    if (action) action();
  });
  $("#startFastMoneyBtn").addEventListener("click", startFastMoney);
  $("#matchFastAnswerBtn").addEventListener("click", matchFastAnswer);
  $("#submitFastAnswerBtn").addEventListener("click", submitFastAnswer);
  $("#fastAnswerInput").addEventListener("keydown", event => { if (event.key === "Enter") submitFastAnswer(); });
  $("#finishFastMoneyBtn").addEventListener("click", () => $("#fastMoneyScreen").classList.add("hidden"));
  $("#backToSetupBtn").addEventListener("click", () => { game = null; renderSetup(); setScreen("setupScreen"); });
  $("#playAgainBtn").addEventListener("click", () => { game = null; renderSetup(); setScreen("setupScreen"); });
  document.addEventListener("keydown", event => {
    if ($("#questionDialog").open || $("#confirmDialog").open || event.target.matches("input,textarea,select")) return;
    if (!game || $("#gameScreen").classList.contains("hidden")) return;
    if (event.code === "Space") { event.preventDefault(); togglePause(); return; }
    if (event.key.toLowerCase() === "x") { addStrike(); return; }
    const answerIndex = Number(event.key) - 1;
    if (answerIndex >= 0 && answerIndex <= 8) revealAnswer(answerIndex);
  });

  renderSetup();
})();
