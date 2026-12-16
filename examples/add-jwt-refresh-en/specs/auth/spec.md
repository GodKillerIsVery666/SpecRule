# auth Delta Specification

## ADDED Requirements

### Requirement: Single-Use Refresh Token Rotation
The system SHALL issue a fresh access and refresh token pair upon valid refresh submission and immediately invalidate the previous refresh token.

#### Scenario: Valid refresh token rotates cleanly
- **GIVEN** an active, unexpired, unused refresh token
- **WHEN** the client submits `POST /api/auth/refresh`
- **THEN** a new token pair is returned and the previous token is marked consumed

#### Scenario: Replayed refresh token revokes token family
- **GIVEN** a refresh token that has already been consumed
- **WHEN** an actor submits that consumed token again
- **THEN** the endpoint returns HTTP 401 and revokes all active tokens in the family
