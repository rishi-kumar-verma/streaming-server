/* eslint-disable no-console */
/**
 * Bootstrap Kafka topics used across the platform.
 *
 * Topics map 1:1 with significant business events. Partitions are sized
 * for the volume of traffic expected per topic in development. In a
 * production deployment partition counts and replication should be tuned
 * via Terraform / Helm chart values.
 */
const { Kafka } = require("kafkajs");

const brokers = (process.env.KAFKA_BROKERS || "localhost:9092").split(",");

const TOPICS = [
  // Auth domain
  { topic: "user.registered", numPartitions: 3 },
  { topic: "user.subscribed", numPartitions: 3 },
  { topic: "channel.created", numPartitions: 3 },

  // Video domain
  { topic: "video.uploaded", numPartitions: 6 },
  { topic: "video.transcoded", numPartitions: 6 },
  { topic: "video.viewed", numPartitions: 12 },
  { topic: "video.deleted", numPartitions: 3 },

  // Engagement domain
  { topic: "comment.created", numPartitions: 6 },
  { topic: "like.toggled", numPartitions: 6 },

  // Notifications domain
  { topic: "notification.dispatch", numPartitions: 3 },

  // Premium / Subscriptions domain
  { topic: "user.premium.activated", numPartitions: 3 },
  { topic: "user.premium.cancelled", numPartitions: 3 },
  { topic: "user.premium.expired", numPartitions: 3 },

  // Payments domain
  { topic: "payment.success", numPartitions: 3 },
  { topic: "payment.failed", numPartitions: 3 },
  { topic: "payment.refunded", numPartitions: 3 },

  // Ads domain
  { topic: "ad.impression", numPartitions: 6 },
  { topic: "ad.click", numPartitions: 3 },

  // Dead letter queue (mirror of every topic with `.dlq` suffix)
  { topic: "platform.dlq", numPartitions: 3 },
];

(async () => {
  const kafka = new Kafka({ clientId: "topic-bootstrapper", brokers });
  const admin = kafka.admin();
  await admin.connect();

  const existing = await admin.listTopics();
  const toCreate = TOPICS.filter((t) => !existing.includes(t.topic));

  if (toCreate.length === 0) {
    console.log("✅ All Kafka topics already exist.");
  } else {
    await admin.createTopics({
      waitForLeaders: true,
      topics: toCreate.map((t) => ({
        topic: t.topic,
        numPartitions: t.numPartitions,
        replicationFactor: 1,
        configEntries: [
          { name: "cleanup.policy", value: "delete" },
          { name: "retention.ms", value: String(7 * 24 * 60 * 60 * 1000) },
        ],
      })),
    });
    console.log(`✅ Created topics: ${toCreate.map((t) => t.topic).join(", ")}`);
  }

  await admin.disconnect();
})().catch((err) => {
  console.error("❌ Failed to bootstrap Kafka topics", err);
  process.exit(1);
});
