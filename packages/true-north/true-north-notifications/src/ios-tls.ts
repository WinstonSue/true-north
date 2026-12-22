/** Per-installation issuer. Only the public DER certificate leaves the desktop. */
import forge from 'node-forge'
import { randomBytes, X509Certificate } from 'node:crypto'
import { promisify } from 'node:util'

const { pki } = forge
const generate = promisify(pki.rsa.generateKeyPair)
function certificate(name: string, days: number) {
  const cert = pki.createCertificate()
  cert.serialNumber = '01' + randomBytes(15).toString('hex')
  cert.validity.notBefore = new Date(Date.now() - 60000)
  cert.validity.notAfter = new Date(Date.now() + days * 86400000)
  cert.setSubject([{ name: 'commonName', value: name }])
  return cert
}

/**
 * Issue a private LAN server certificate, retaining the issuer across renewals.
 * @param host - Local DNS name or IPv4 address advertised to the phone.
 * @param issuer - Previously stored installation credentials.
 * @returns PEM keys for the credential store and the public trust anchor.
 */
export async function issueLocalCertificate(
  host: string,
  issuer?: { root: string; signer: string },
): Promise<{ root: string; signer: string; cert: string; key: string }> {
  const ca = issuer
    ? pki.certificateFromPem(issuer.root)
    : certificate('True North ' + randomBytes(6).toString('hex'), 3650)
  const signer = issuer ? pki.privateKeyFromPem(issuer.signer) : (await generate({ bits: 2048 })).privateKey
  if (!issuer) {
    ca.publicKey = pki.setRsaPublicKey(signer.n, signer.e)
    ca.setIssuer(ca.subject.attributes)
    ca.setExtensions([
      { name: 'basicConstraints', critical: true, cA: true, pathLenConstraint: 0 },
      { name: 'keyUsage', critical: true, keyCertSign: true, cRLSign: true },
      { name: 'subjectKeyIdentifier' },
    ])
    ca.sign(signer, forge.md.sha256.create())
  }
  const pair = await generate({ bits: 2048 })
  const leaf = certificate(host, 365)
  leaf.publicKey = pair.publicKey
  leaf.setIssuer(ca.subject.attributes)
  leaf.setExtensions([
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
    { name: 'extKeyUsage', serverAuth: true },
    { name: 'subjectAltName', altNames: [host.endsWith('.local') ? { type: 2, value: host } : { type: 7, ip: host }] },
  ])
  leaf.sign(signer, forge.md.sha256.create())
  const cert = pki.certificateToPem(leaf)
  const root = pki.certificateToPem(ca)
  if (!new X509Certificate(cert).verify(new X509Certificate(root).publicKey)) throw new Error('Issuer mismatch')
  return { root, signer: pki.privateKeyToPem(signer), cert, key: pki.privateKeyToPem(pair.privateKey) }
}
