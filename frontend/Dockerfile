FROM node:24-alpine
RUN apk add --no-cache bash
WORKDIR /app
EXPOSE 5173
CMD ["sh", "-c", "touch /tmp/app.log && tail -F /tmp/app.log"]
