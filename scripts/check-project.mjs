import assert from "node:assert/strict";
import { TOPICS } from "../shared/questions.js";

assert.equal(TOPICS.length, 12, "Er moeten precies 12 onderwerpen zijn.");
assert.equal(TOPICS.reduce((sum, topic) => sum + topic.questions.length, 0), 60, "Er moeten precies 60 vragen zijn.");

const ids = new Set();
for (const topic of TOPICS) {
  assert.ok(topic.id && topic.title && topic.icon, `Onderwerp mist metadata: ${topic.title}`);
  assert.ok(!ids.has(topic.id), `Dubbel onderwerp-id: ${topic.id}`);
  ids.add(topic.id);
  assert.equal(topic.questions.length, 5, `${topic.title} moet precies 5 vragen hebben.`);
  for (const [index, question] of topic.questions.entries()) {
    assert.ok(question.q?.trim(), `Vraag ${index + 1} van ${topic.title} is leeg.`);
    assert.ok(question.a?.trim(), `Antwoord ${index + 1} van ${topic.title} is leeg.`);
  }
}

console.log("Projectcontrole geslaagd: 12 onderwerpen en 60 vragen gecontroleerd.");
