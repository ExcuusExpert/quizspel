import assert from "node:assert/strict";
import { TOPICS } from "../shared/questions.js";
import { lightAmbientSceneCommands, lightColorCommands, tuyaConfigured } from "../worker/tuya.js";

assert.equal(TOPICS.length, 13, "Er moeten precies 13 onderwerpen zijn.");
assert.equal(TOPICS.filter((topic) => topic.type !== "drawing" && topic.type !== "flappy" && topic.type !== "finale").reduce((sum, topic) => sum + topic.questions.length, 0), 50, "Er moeten precies 50 quizvragen zijn naast de teken- en Flappy-rondes.");

assert.equal(TOPICS.filter((topic) => topic.type === "drawing").length, 1, "Er moet precies één tekenronde zijn.");
assert.equal(TOPICS.filter((topic) => topic.type === "flappy").length, 1, "Er moet precies één Flappy Challenge zijn.");
assert.equal(TOPICS.filter((topic) => topic.type === "finale").length, 1, "Er moet precies één finale zijn.");
assert.equal(TOPICS.at(-1).type, "finale", "De finale moet het laatste onderdeel zijn.");
const ids = new Set();
for (const topic of TOPICS) {
  assert.ok(topic.id && topic.title && topic.icon, `Onderwerp mist metadata: ${topic.title}`);
  assert.ok(!ids.has(topic.id), `Dubbel onderwerp-id: ${topic.id}`);
  ids.add(topic.id);
  if (topic.type === "flappy" || topic.type === "finale") continue;
  if (topic.type === "drawing") {
    assert.equal(topic.drawingPrompts.length, 5, "De tekenronde moet precies 5 opdrachten hebben.");
    for (const [index, prompt] of topic.drawingPrompts.entries()) assert.ok(prompt?.trim(), `Tekenopdracht ${index + 1} is leeg.`);
    continue;
  }
  assert.equal(topic.questions.length, 5, `${topic.title} moet precies 5 vragen hebben.`);
  for (const [index, question] of topic.questions.entries()) {
    assert.ok(question.q?.trim(), `Vraag ${index + 1} van ${topic.title} is leeg.`);
    assert.ok(question.a?.trim(), `Antwoord ${index + 1} van ${topic.title} is leeg.`);
  }
}

assert.equal(tuyaConfigured({
  TUYA_ACCESS_ID: "id",
  TUYA_ACCESS_SECRET: "secret",
  TUYA_DEVICE_ID: "device"
}), true, "Tuya moet met de ingestelde ACCESS_ID/ACCESS_SECRET-secrets actief zijn.");
assert.deepEqual(lightColorCommands("red"), [
  { code: "switch_led", value: true },
  { code: "work_mode", value: "colour" },
  { code: "colour_data_v2", value: { h: 0, s: 1000, v: 1000 } }
], "De kleuractie moet het standaard datapuntformaat van de lamp gebruiken.");
assert.deepEqual(lightColorCommands("red", 200), [
  { code: "switch_led", value: true },
  { code: "work_mode", value: "colour" },
  { code: "colour_data_v2", value: { h: 0, s: 1000, v: 200 } }
], "De kleuractie moet ook een lage maar niet-nul helderheid ondersteunen.");
assert.deepEqual(lightAmbientSceneCommands(), [
  {
    code: "scene_data_v2",
    value: {
      scene_num: 7,
      scene_units: [
        { unit_change_mode: "gradient", unit_switch_duration: 29, unit_gradient_duration: 29, bright: 0, temperature: 0, h: 1, s: 1000, v: 1000 },
        { unit_change_mode: "gradient", unit_switch_duration: 29, unit_gradient_duration: 29, bright: 0, temperature: 0, h: 224, s: 1000, v: 1000 }
      ]
    }
  },
  { code: "work_mode", value: "scene" },
  { code: "switch_led", value: true }
], "De normale stand moet de door het apparaat gerapporteerde rood-blauwe scène starten.");

console.log("Projectcontrole geslaagd: quizinhoud, tekenronde, Flappy Challenge en Tuya-lampcommando's gecontroleerd.");
