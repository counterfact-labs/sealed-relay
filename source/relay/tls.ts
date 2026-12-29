import { createPrivateKey, generateKeyPairSync, randomBytes, sign, X509Certificate } from "node:crypto";
import { BitString, fromBER, Integer, OctetString, Utf8String } from "asn1js";
import { AlgorithmIdentifier, AttributeTypeAndValue, BasicConstraints, Certificate, Extension, ExtKeyUsage, GeneralName, GeneralNames,
  PublicKeyInfo, RelativeDistinguishedNames, Time } from "pkijs";
import { tlsDnsName } from "../contract/attestation.ts";
import { tlsIdentityBindingValue } from "../contract/tls-identity-binding-value.ts";

type TlsCredentials = { key: string; cert: string; spkiSha256: string };
type CertificateName = { dns: string } | { ip: readonly number[] };

/** Only the workload creates this key; its published attestation makes the leaf a client trust anchor. */
export function generateTlsCredentials(options: { names: readonly string[]; now?: () => number }): TlsCredentials {
  try {
    const names = options.names.map(value => tlsDnsName.parse(value));
    if (!names.length || names.length > 16 || new Set(names).size !== names.length) throw new Error();
    return issueTlsCredentials(names[0], names.map(dns => ({ dns })), options.now);
  } catch {
    throw new Error("Cannot generate workload TLS credentials");
  }
}

/** Development uses fixed loopback SANs so its certificate cannot authenticate a remote relay. */
export function generateDevelopmentTlsCredentials(): TlsCredentials {
  return issueTlsCredentials("localhost", [{ dns: "localhost" }, { ip: [127, 0, 0, 1] }]);
}

function issueTlsCredentials(commonName: string, names: readonly CertificateName[], nowMs: () => number = Date.now): TlsCredentials {
  try {
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    // A positive random serial prevents reuse across process starts without persisting identity.
    const serial = randomBytes(16);
    serial[0] = (serial[0] & 0x7f) | 0x01;
    const name = new RelativeDistinguishedNames({ typesAndValues: [new AttributeTypeAndValue({
      type: "2.5.4.3", value: new Utf8String({ value: commonName }),
    })] });
    const algorithm = new AlgorithmIdentifier({ algorithmId: "1.2.840.10045.4.3.2" });
    const now = Math.floor(nowMs() / 1000) * 1000;
    const certificate = new Certificate({ version: 2, serialNumber: new Integer({ valueHex: new Uint8Array(serial).buffer }),
      issuer: name, subject: name, signature: algorithm, signatureAlgorithm: algorithm,
      notBefore: new Time({ value: new Date(now - 5 * 60_000) }), notAfter: new Time({ value: new Date(now + 365 * 24 * 60 * 60 * 1000) }),
      subjectPublicKeyInfo: new PublicKeyInfo({ schema: fromBER(publicKey.export({ type: "spki", format: "der" })).result }),
      extensions: [
        new Extension({ extnID: "2.5.29.19", critical: true, extnValue: new BasicConstraints({ cA: false }).toSchema().toBER(false) }),
        new Extension({ extnID: "2.5.29.15", critical: true,
          extnValue: new BitString({ unusedBits: 7, valueHex: new Uint8Array([0x80]).buffer }).toBER(false) }),
        new Extension({ extnID: "2.5.29.17", extnValue: new GeneralNames({ names: names.map(value => "dns" in value
          ? new GeneralName({ type: 2, value: value.dns })
          : new GeneralName({ type: 7, value: new OctetString({ valueHex: new Uint8Array(value.ip).buffer }) })) }).toSchema().toBER(false) }),
        new Extension({ extnID: "2.5.29.37", extnValue: new ExtKeyUsage({ keyPurposes: ["1.3.6.1.5.5.7.3.1"] }).toSchema().toBER(false) }),
      ],
    });
    // Node signs synchronously; PKIjs only encodes the certificate and its signed body.
    certificate.tbsView = new Uint8Array(certificate.encodeTBS().toBER(false));
    certificate.signatureValue = new BitString({ valueHex: new Uint8Array(sign("sha256", certificate.tbsView, privateKey)).buffer });
    const encoded = Buffer.from(certificate.toSchema().toBER(false)).toString("base64");
    const cert = `-----BEGIN CERTIFICATE-----\n${encoded.match(/.{1,64}/g)!.join("\n")}\n-----END CERTIFICATE-----`;
    const key = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const leaf = new X509Certificate(cert);
    if (!leaf.checkPrivateKey(createPrivateKey(key)) || !leaf.verify(leaf.publicKey)) throw new Error();
    return { key, cert, spkiSha256: tlsIdentityBindingValue(cert).nonces[0] };
  } catch {
    throw new Error("Cannot generate workload TLS credentials");
  }
}
