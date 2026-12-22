 docker run -ti -e SERVER_SECRET=dev-only-token-secret-change-before-deployment \
 -e MONGO_URL=mongodb://127.0.0.1:27017 \
 -e MINIO_ENDPOINT=minio \
 -e MINIO_ACCESS_KEY=minioadmin \
 -e MINIO_SECRET_KEY=minioadmin \
 --rm --network host \
 platformcollective/tool node ./bundle upgrade