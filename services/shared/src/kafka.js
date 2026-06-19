const { Kafka, logLevel, Partitioners } = require("kafkajs");
const { createLogger } = require("./logger");
const { TOPICS } = require("./topics");

const log = createLogger("kafka");

/**
 * Build a configured KafkaJS client for the calling service. The clientId
 * is used by Kafka for log/metric attribution and for consumer group
 * coordination so it MUST be unique per logical service.
 *
 * Supports cloud Kafka (Upstash, Confluent, MSK) via SASL env vars:
 *   KAFKA_USERNAME, KAFKA_PASSWORD, KAFKA_SASL_MECHANISM (default: scram-sha-256)
 */
function createKafka(clientId) {
  const brokers = (process.env.KAFKA_BROKERS || "localhost:9092").split(",");
  const config = {
    clientId,
    brokers,
    logLevel: logLevel.NOTHING,
    retry: { initialRetryTime: 300, retries: 8 },
  };

  // Enable SASL + TLS for cloud Kafka providers (Upstash, Confluent, MSK IAM, etc.)
  if (process.env.KAFKA_USERNAME && process.env.KAFKA_PASSWORD) {
    config.ssl = true;
    config.sasl = {
      mechanism: process.env.KAFKA_SASL_MECHANISM || "scram-sha-256",
      username: process.env.KAFKA_USERNAME,
      password: process.env.KAFKA_PASSWORD,
    };
  }

  return new Kafka(config);
}

/**
 * Create a producer that emits structured JSON envelopes. Every message is
 * tagged with the originating service, an event name, and a timestamp so
 * downstream consumers can filter / route without unpacking the payload.
 */
async function createProducer(kafka, service) {
  const producer = kafka.producer({
    allowAutoTopicCreation: false,
    // The legacy partitioner is being removed in KafkaJS v3 so we explicitly
    // opt into the default which hashes by key.
    createPartitioner: Partitioners.DefaultPartitioner,
    idempotent: true,
  });
  await producer.connect();

  return {
    /**
     * Emit a domain event onto a topic.
     * @param {string} topic   target topic
     * @param {string} event   event name, e.g. "VideoUploaded"
     * @param {object} payload event body
     * @param {string} [key]   partition key (e.g. videoId) for ordering
     */
    async emit(topic, event, payload, key) {
      const envelope = {
        event,
        emittedBy: service,
        emittedAt: new Date().toISOString(),
        payload,
      };
      await producer.send({
        topic,
        messages: [
          {
            key: key || null,
            value: JSON.stringify(envelope),
            headers: { event, service },
          },
        ],
        acks: -1, // wait for all in-sync replicas
      });
      log.debug({ topic, event, key }, "kafka emit");
    },
    async disconnect() {
      await producer.disconnect();
    },
  };
}

/**
 * Subscribe to one or more topics with a single shared handler. Errors
 * thrown from `handler` are logged and pushed onto the DLQ so the
 * consumer doesn't get stuck on a poison-pill message.
 */
async function createConsumer(kafka, { groupId, topics, handler, dlqProducer }) {
  const consumer = kafka.consumer({ groupId, allowAutoTopicCreation: false });
  await consumer.connect();
  for (const topic of topics) {
    await consumer.subscribe({ topic, fromBeginning: false });
  }

  await consumer.run({
    eachMessage: async ({ topic, partition, message }) => {
      const raw = message.value?.toString() ?? "{}";
      let envelope;
      try {
        envelope = JSON.parse(raw);
      } catch (err) {
        log.error({ topic, err }, "Failed to parse Kafka message");
        return;
      }

      try {
        await handler({
          topic,
          partition,
          key: message.key?.toString(),
          ...envelope,
        });
      } catch (err) {
        log.error({ topic, err: err.message }, "Handler error → DLQ");
        if (dlqProducer) {
          await dlqProducer.emit(TOPICS.DLQ, "HandlerFailure", {
            originalTopic: topic,
            originalEvent: envelope.event,
            error: err.message,
            payload: envelope.payload,
          });
        }
      }
    },
  });

  return {
    async disconnect() {
      await consumer.disconnect();
    },
  };
}

module.exports = { createKafka, createProducer, createConsumer };
