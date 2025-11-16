import express from 'express'
import request from 'supertest'
import { messagesRouter } from '../routes/messages'

describe('messages routes security', () => {
  const buildApp = () => {
    const app = express()
    app.use(express.json())
    app.use('/api/messages', messagesRouter)
    return app
  }

  it('rejects missing wallet header with 401', async () => {
    const app = buildApp()

    await request(app)
      .get('/api/messages/conversations')
      .expect(401)
  })

  it('returns empty conversations array for new wallet', async () => {
    const app = buildApp()

    const response = await request(app)
      .get('/api/messages/conversations')
      .set('X-Wallet-Address', '5Np9ehpBRVJYK9aN6xFBLyA1cWHHQcDVXkVAQ5dE5xKX')
      .expect(200)

    expect(response.body).toMatchObject({
      success: true,
      conversations: [],
    })
  })
})

