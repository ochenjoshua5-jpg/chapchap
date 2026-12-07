import {Express} from 'express'

import {AppContext} from '../context.js'

export default function (ctx: AppContext, app: Express) {
  return app.get('/.well-known/apple-app-site-association', (req, res) => {
    res.json({
      applinks: {
        apps: [],
        details: [
          {
            appID: 'TODO_APPLE_TEAM_ID.ochenjoshua.company.chapchap',
            paths: ['*'],
          },
        ],
      },
      appclips: {
        apps: ['TODO_APPLE_TEAM_ID.ochenjoshua.company.chapchap.AppClip'],
      },
    })
  })
}
