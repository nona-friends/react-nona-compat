const names = { basic: 'Basic', bearer: 'Bearer', apikey: 'API key' }

export function authName(request) {
  return names[request.auth?.type] || (request.inherit ? 'Inherit' : 'No auth')
}

export function authHint(request, entry) {
  if (request.inherit && entry?.inheritedAuth?.type === 'apikey') {
    return entry.inheritedAuth.placement === 'queryparams'
      ? 'Inherited API key · visible in the URL' : 'Inherited API key · header'
  }
  if (request.inherit) return 'Inherited · ' + (names[entry?.inheritedAuth?.type] || 'no parent credentials')
  if (request.auth?.placement === 'queryparams') return 'The API key will be visible in the URL. Saving writes plain text.'
  return 'Credentials are stored in plain text or as variable references.'
}

export function nextAuth(request, entry) {
  if (request.inherit) return { inherit: false, auth: undefined }
  if (!request.auth) return { inherit: false, auth: { type: 'basic', username: '', password: '' } }
  if (request.auth.type === 'basic') return { auth: { type: 'bearer', token: '' } }
  if (request.auth.type === 'bearer') return { auth: { type: 'apikey', key: '', value: '', placement: 'header' } }
  return { auth: undefined, inherit: !!entry }
}

export default function AuthFields({ request, edit, onText, disabled }) {
  const { auth } = request
  const change = field => onText(value => edit({ auth: { ...auth, [field]: value } }))
  if (auth?.type === 'basic') return <row>
    <text width={90}>Username</text>
    <input aria-label="Username" disabled={disabled} value={auth.username} onChange={change('username')} />
    <text width={90}>Password</text>
    <input type="password" aria-label="Password" disabled={disabled} value={auth.password} onChange={change('password')} />
  </row>
  if (auth?.type === 'apikey') return <row>
    <text width={52}>Key</text>
    <input aria-label="API key name" disabled={disabled} value={auth.key} onChange={change('key')} />
    <text width={60}>Value</text>
    <input type="password" aria-label="API key value" disabled={disabled} value={auth.value} onChange={change('value')} />
    <button width={132} disabled={disabled || request.bodyType === 'grpc'}
      onClick={() => edit({ auth: { ...auth, placement: auth.placement === 'header' ? 'queryparams' : 'header' } })}>
      {auth.placement === 'header' ? 'Header' : 'Query param'}
    </button>
  </row>
  if (auth?.type === 'bearer') return <row>
    <text width={80}>Token</text>
    <input type="password" aria-label="Bearer token" disabled={disabled} value={auth.token} onChange={change('token')} />
  </row>
  return <text>{request.inherit ? 'The nearest folder or collection determines authentication.' :
    'Choose Basic, Bearer or an API key.'}</text>
}
