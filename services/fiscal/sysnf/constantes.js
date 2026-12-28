/*
 * Documentos que o SAX Web emite pelo SysNF. A configuração da empresa fica em principal.empresas (por FILIAL): SYSNF_URL,
 * SYSNF_TOKEN_EMITENTE (X-Emitente-Token, o mesmo para todos os documentos) e SYSNF_TIPOS, que diz quais documentos a empresa
 * pode emitir. O token da aplicação (X-API-Key) é do servidor: SYSNF_TOKEN no .env. O resultado fica em cad_nf, como o desktop
 * (NFS-e: *_NFSE; NFC-e e NF-e: *_NFE; modelo da série: NFC-e 65, NF-e 55, NFS-e 99). O CT-e (modelo 57) fica em cad_cte
 * (*_CTE) e xml_cte, e o MDF-e (modelo 58) em cad_mdfe (*_mdfe) e xml_mdfe. A DC-e (declaração
 * de conteúdo, modelo 99) fica em declaracao_conteudo_eletronica.
 */
const DOCUMENTOS = {
	nfse: { chave: 'nfse', nome: 'NFS-e', modelo: 99 },
	nfce: { chave: 'nfce', nome: 'NFC-e', modelo: 65 },
	nfe: { chave: 'nfe', nome: 'NF-e', modelo: 55 },
	cte: { chave: 'cte', nome: 'CT-e', modelo: 57 },
	mdfe: { chave: 'mdfe', nome: 'MDF-e', modelo: 58 },
	dce: { chave: 'dce', nome: 'DC-e', modelo: 99 },
};
const TIPOS = Object.keys(DOCUMENTOS);


/** CRT do SysNF a partir de empresas.REGIME_TRIBUT: S = Simples Nacional, SE = excesso de sublimite, N = Regime Normal. */
const CRT = { S: '1', SE: '2', N: '3' };

const AMBIENTES = ['homologacao', 'producao'];

module.exports = { DOCUMENTOS, TIPOS, CRT, AMBIENTES };
