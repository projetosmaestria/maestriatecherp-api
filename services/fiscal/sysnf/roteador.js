const b = require('./banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const parametros = require('./parametros');

/*
 * Qual documento fiscal um faturamento é e se a empresa o emite pelo SysNF.
 *
 * Serve ao botão "Transmitir" do Gerenciador de faturamentos (POST /faturamentos/transmitir) e à tela do faturamento
 * (GET /sysnf/faturamento/:id): com o documento habilitado na empresa (empresas.SYSNF_URL + SYSNF_TIPOS) a emissão vai pelo
 * SysNF; sem ele segue o caminho antigo (serviço do desktop), como sempre foi.
 *
 *   série modelo 55 -> NF-e · série modelo 65 -> NFC-e · outra série com serviços (mvto_servicos) -> NFS-e · senão nenhum.
 *
 * Nada de banco no topo do arquivo (a API sobe sem empresa): tudo é lido dentro das funções.
 */

const PRI = () => bancoEmpresa.banco('principal');
const texto = (v) => (v === null || v === undefined ? '' : String(v).trim());
const int = (v) => Math.trunc(Number(v) || 0);
// O desktop grava 0 onde não há protocolo
const semZeros = (v) => (/^0*$/.test(texto(v)) ? '' : texto(v));

const NOMES = { nfe: 'NF-e', nfce: 'NFC-e', nfse: 'NFS-e' };

/** Tipo do documento de um cabeçalho já lido (modelo da série e se tem serviços). */
function tipoDoDocumento(modelo, temServicos) {
	const m = texto(modelo);
	if (m === '55') return 'nfe';
	if (m === '65') return 'nfce';
	return temServicos ? 'nfse' : null;
}

/**
 * Situação do faturamento como documento fiscal. `usa_sysnf` só é verdadeiro se a empresa tem o endereço do SysNF e o tipo marcado.
 * Devolve null quando o faturamento não existe.
 */
async function documento(fatur, t = null) {
	const [n] = await b.consultar(`SELECT N.CODIGO, N.FILIAL, N.NUMERO_NF, N.SITUACAO_NFE, N.CHAVE_NFE, N.PROTOCOLO_NFE, N.AMBIENTE_NFE, N.ULT_MOTIVO_NFE,
			N.SITUACAO_NFSE, N.NUMERO_NFSE, N.COD_VERIFICACAO_NFSE, N.ULT_MOTIVO_NFSE, S.MODELO,
			(SELECT COUNT(*) FROM ${PRI()}.mvto_servicos MS WHERE MS.CHAVE_MVTO = N.CODIGO) AS QTD_SERVICOS
		FROM ${PRI()}.cad_nf N LEFT JOIN ${PRI()}.series S ON S.CODIGO = N.SERIE WHERE N.CODIGO = :f`, { f: int(fatur) }, t);
	if (!n) return null;

	const tipo = tipoDoDocumento(n.MODELO, int(n.QTD_SERVICOS) > 0);
	let usaSysnf = false;
	if (tipo) {
		try { usaSysnf = (await parametros.ler(int(n.FILIAL))).emite(tipo); } catch (e) { usaSysnf = false; }
	}

	const servico = tipo === 'nfse';
	return {
		codigo: int(n.CODIGO), filial: int(n.FILIAL), tipo, nome: tipo ? NOMES[tipo] : null, usa_sysnf: usaSysnf,
		situacao: texto(servico ? n.SITUACAO_NFSE : n.SITUACAO_NFE) || 'N',
		numero: servico ? int(n.NUMERO_NFSE) : int(n.NUMERO_NF),
		chave_acesso: servico ? texto(n.COD_VERIFICACAO_NFSE) : texto(n.CHAVE_NFE),
		protocolo: servico ? '' : semZeros(n.PROTOCOLO_NFE),
		ambiente: servico ? null : int(n.AMBIENTE_NFE) || null,
		motivo: texto(servico ? n.ULT_MOTIVO_NFSE : n.ULT_MOTIVO_NFE),
	};
}

module.exports = { documento, tipoDoDocumento, NOMES };
