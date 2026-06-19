I am building a YouTube-like video streaming platform using:

- React microfrontend architecture (Module Federation)
- Node.js microservices with Kafka
- GraphQL API Gateway
- MongoDB database

Now I want to extend my system with the following infrastructure components:

1. CDN (CloudFront or Cloudflare) for video delivery
2. Object storage (AWS S3) for storing uploaded videos
3. Redis for caching (video metadata, recommendations, session data)
4. FFmpeg-based transcoding service for adaptive bitrate streaming (HLS/DASH)

Please provide:

1. Updated end-to-end architecture diagram including CDN, S3, Redis, and FFmpeg workers
2. Detailed flow for video upload → processing → streaming via CDN
3. Node.js implementation for:
   - Uploading video to S3 using pre-signed URLs
   - Triggering Kafka event after upload
4. FFmpeg worker service:
   - How it consumes Kafka events
   - How it generates HLS (m3u8 + segments)
5. Redis usage patterns:
   - Caching GraphQL responses
   - Caching recommendations
   - Rate limiting
6. CDN integration:
   - How CDN serves HLS streams
   - Cache invalidation strategy
7. Security best practices:
   - Signed URLs for video playback
   - Prevent unauthorized downloads
8. Deployment setup:
   - Docker + docker-compose for local setup
   - Suggested AWS architecture (S3 + CloudFront + ECS/EKS)
9. Folder structure for all services (microservices + workers)

Keep the solution production-ready, scalable, and aligned with microservices + event-driven architecture.
Provide code snippets where needed.


