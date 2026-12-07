/*
 * Documentos que o SAX Web emite pelo SysNF. A configuração fica num lugar só por empresa (principal.param_nfse, uma linha
 * por FILIAL): SYSNF_URL, SYSNF_TOKEN (X-API-Key), SYSNF_TOKEN_EMITENTE (X-Emitente-Token, o mesmo para os três documentos)
 * e SYSNF_TIPOS, que diz quais documentos a empresa pode emitir. O resultado fica em cad_nf, como o desktop
 * (NFS-e: *_NFSE; NFC-e e NF-e: *_NFE; modelo da série: NFC-e 65, NF-e 55, NFS-e 99).
 */
const DOCUMENTOS = {
	nfse: { chave: 'nfse', nome: 'NFS-e', modelo: 99 },
	nfce: { chave: 'nfce', nome: 'NFC-e', modelo: 65 },
	nfe: { chave: 'nfe', nome: 'NF-e', modelo: 55 },
};
const TIPOS = Object.keys(DOCUMENTOS);


/** CRT do SysNF a partir de empresas.REGIME_TRIBUT: S = Simples Nacional, SE = excesso de sublimite, N = Regime Normal. */
const CRT = { S: '1', SE: '2', N: '3' };

const AMBIENTES = ['homologacao', 'producao'];

module.exports = { DOCUMENTOS, TIPOS, CRT, AMBIENTES };
