# Instants App

A lightweight backend service for a mobile application that allows users to create and retrieve photo-based instants.

The application exposes a REST API for uploading photos, creating instants, and retrieving individual instants or the entire collection. Image processing is handled asynchronously through RabbitMQ.

## Features

- RESTful API for creating and retrieving instants.
- Photo upload and asynchronous image processing.
- Message-based communication through RabbitMQ.
- Data persistence using MongoDB.
- Docker-based development environment.
- Automated testing and code coverage.

## Tech Stack

| Technology | Purpose |
|---|---|
| [Node.js](https://nodejs.org/) | JavaScript runtime |
| [Express.js](https://expressjs.com/) | REST API framework |
| [MongoDB](https://www.mongodb.com/) | Document-oriented database |
| [Mongoose](https://mongoosejs.com/) | Object Data Modeling (ODM) |
| [RabbitMQ](https://www.rabbitmq.com/) | Message broker |
| [Docker](https://www.docker.com/) | Containerization |

## Getting Started

### Prerequisites

Install the tools you need for your workflow.

- [Node.js 24 LTS](https://nodejs.org/) for running commands locally
- [Docker with Compose](https://www.docker.com/products/docker-desktop/) for running the stack in containers

### Installation

Clone the repository.

```bash
git clone git@github.com:fabiomangano/instants-app.git
cd instants-app
```

### Running Locally

Start the application in development mode. Docker installs the dependencies from the lockfile during the build.

```bash
npm run start-dev
```

## API Overview

The application exposes three main operations:

| Method | Description |
|---|---|
| `POST` | Create a new instant by uploading a photo |
| `GET` | Retrieve a specific instant |
| `GET` | Retrieve all instants |

A Postman collection and a sample image are included in the repository to facilitate manual API testing.

### Testing the API

1. Import the provided collection into [Postman](https://www.postman.com/).
2. Send a request to create a new instant using the sample image.
3. Verify that the original image is stored in the `uploads` directory.
4. Verify that the processed image is generated in the `instants` directory.
5. Retrieve the created instant through the API.

A MongoDB client, such as [MongoDB Compass](https://www.mongodb.com/products/tools/compass), can be used to inspect persisted data.

## Testing

Run lint and the test suite locally.

```bash
npm ci
npm run lint
npm test
```

Run the integration tests with MongoDB and RabbitMQ in Docker Compose.

```bash
npm run start-test
```

Integration tests use a temporary database and a dedicated RabbitMQ queue. Set `TEST_MONGODB_SERVER_URL` to include the MongoDB tests in a local run, and `TEST_RABBITMQ_SERVER_URL` to exercise the full upload and thumbnail flow.

### Code Coverage

Generate the code coverage report:

```bash
npm run coverage
```

## Production Mode

Start the application in production mode:

```bash
npm start
```

## Architectural Considerations

- `src/features/instants` contains the routes, controller, service, model, and photo processing.
- `src/infrastructure` contains the MongoDB and RabbitMQ adapters.
- `src/app.js` assembles Express and `src/server.js` manages startup and shutdown.
- `test/unit` contains unit tests and `test/integration` exercises the HTTP API and the full upload flow.
- `src/uploads` and `src/instants` hold uploaded originals and generated thumbnails.

This project was developed as a simplified implementation of a backend service for a real-world mobile application.

Several architectural decisions were intentionally made to keep the implementation lightweight and focused on the original assignment requirements.

| Concern | Current implementation | Production-oriented alternative |
|---|---|---|
| File storage | Local filesystem | Object storage, such as Amazon S3 |
| Image processing | RabbitMQ consumer running alongside the API | Independent worker service |
| Configuration management | Repository-based configuration files | Environment-based configuration and dedicated secrets management |

In a production environment, these improvements would provide better scalability, security, fault isolation, and maintainability.

## Author

**Fabio Mangano**

[GitHub](https://github.com/fabiomangano)
