FROM node:24-alpine AS frontend
WORKDIR /shop
COPY package*.json ./
RUN npm ci
COPY index.html tsconfig.json vite.config.mjs ./
COPY ui ui
COPY public/photos public/photos
RUN npm run build

FROM maven:3.9-eclipse-temurin-21 AS backend
WORKDIR /shop
COPY pom.xml .
COPY src src
COPY --from=frontend /shop/dist dist
RUN mvn -B package

FROM eclipse-temurin:21-jre
WORKDIR /shop
ENV BIND_ADDRESS=0.0.0.0
COPY --from=backend /shop/target/shiguang.jar .
ENTRYPOINT ["java","-jar","shiguang.jar"]
