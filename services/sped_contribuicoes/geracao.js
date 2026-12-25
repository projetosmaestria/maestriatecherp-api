const crypto = require('crypto');
const b = require('../fiscal/dfe/banco');
const bancoEmpresa = require('../../utils/banco_empresa');
const trava = require('../contabil/fechamento_fiscal/trava');
const { competencia, fecharSaldos, ErroSpedContrib } = require('./cadastro');

/*
 * SPED PIS/COFINS: histórico das gerações (sped_contrib_geracao, scripts_banco/script_sped_contrib_geracao.sql). A montagem
 * em segundo plano fica em execucao.js e a listagem da tela em consulta.js.
 *
 * Regras:
 *   - uma geração por pessoa jurídica de cada vez, qualquer que seja o mês: cada arquivo parte do saldo de créditos do
 *     anterior. Uma geração parada há mais de 2 horas (API reiniciada no meio) é encerrada como erro;
 *   - mês com arquivo transmitido só aceita retificadora, que pede o recibo do arquivo anterior (o transmitido pode ter saído
 *     de outro programa, então a retificadora não exige uma original no SAX Web);
 *   - concluir grava o saldo de créditos do mês na mesma transação; "transmitida" só a partir de concluída; nada é apagado.
 */

const PRI = () => bancoEmpresa.banco('principal');
const SITUACOES = { PROCESSANDO: 'Gerando', CONCLUIDA: 'Concluído', ERRO: 'Com erro', TRANSMITIDA: 'Transmitido' };
const FINALIDADES = { ORIGINAL: 'Original', RETIFICADORA: 'Retificadora' };
const REGIMES = { NAO_CUMULATIVO: 'Não cumulativo (lucro real)', CUMULATIVO: 'Cumulativo (lucro presumido)', AMBOS: 'Os dois regimes' };
const HORAS_TRAVADA = 2;
const mesAno = (ano, mes) => `${String(mes).padStart(2, '0')}/${ano}`;
/** Recibo de entrega, com ou sem a pontuação do PVA: 41 letras e números (0000, campo 05); '' = não informado. */
function lerRecibo(v) {
	const recibo = String(v ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');
	if (recibo && recibo.length !== 41) throw new ErroSpedContrib('invalido', `O recibo tem 41 letras e números, e o informado tem ${recibo.length}. Copie o número inteiro do recibo de entrega.`);
	return recibo;
}
const emUso = (m) => new ErroSpedContrib('em_uso', m);

const lerJson = (t) => { try { return t ? JSON.parse(t) : null; } catch (e) { return null; } };
const formatar = (l) => l && { ...l, OPCOES: lerJson(l.OPCOES) || {}, TOTAIS: lerJson(l.TOTAIS) };
const DATAS = "DATE_FORMAT(DATA_TRANSMISSAO, '%Y-%m-%d') DATA_TRANSMISSAO";

async function ler(id, transaction) {
	const [l] = Number(id) > 0 ? await b.consultar(`SELECT g.*, ${DATAS} FROM ${PRI()}.sped_contrib_geracao g WHERE g.ID = :id${transaction ? ' FOR UPDATE' : ''}`, { id: Number(id) }, transaction) : [];
	return formatar(l) || null;
}

/** Gerações da pessoa jurídica no mês, da mais nova para a mais antiga. */
const doMes = async (raiz, ano, mes) => (await b.consultar(`SELECT g.*, ${DATAS} FROM ${PRI()}.sped_contrib_geracao g WHERE RAIZ_CNPJ = :raiz AND ANO = :ano AND MES = :mes ORDER BY ID DESC`, { raiz, ano, mes })).map(formatar);

/** Última geração que virou arquivo (as opções dela são as sugeridas nos meses seguintes). */
async function ultima(raiz) {
	const [l] = await b.consultar(`SELECT OPCOES FROM ${PRI()}.sped_contrib_geracao WHERE RAIZ_CNPJ = :raiz AND SITUACAO IN ('CONCLUIDA', 'TRANSMITIDA') ORDER BY ID DESC LIMIT 1`, { raiz });
	return l ? formatar(l) : null;
}

/** Confere as regras e abre a geração. g = { raiz, filial, ano, mes, dtIni, dtFin, finalidade, reciboAnterior, codVer, opcoes, usuario }. */
async function abrir(g) {
	return b.emTransacao(null, async (transaction) => {
		// trava a pessoa jurídica: duas gerações ao mesmo tempo partiriam do mesmo saldo de créditos
		await b.consultar(`SELECT FILIAL FROM ${PRI()}.empresas WHERE FILIAL = :filial FOR UPDATE`, { filial: g.filial }, transaction);
		await b.executar(`UPDATE ${PRI()}.sped_contrib_geracao SET SITUACAO = 'ERRO', DATA_FIM = NOW(), MENSAGEM_ERRO = :mensagem
			WHERE RAIZ_CNPJ = :raiz AND SITUACAO = 'PROCESSANDO' AND DATA_INICIO < DATE_SUB(NOW(), INTERVAL ${HORAS_TRAVADA} HOUR)`,
		{ raiz: g.raiz, mensagem: JSON.stringify({ mensagem: `Geração interrompida (mais de ${HORAS_TRAVADA} horas em processamento).` }) }, transaction);
		await trava.exigirAberto((g.filiais || [g.filial]).map((filial) => ({ filial, data: g.dtIni })), 'gerar o SPED PIS/COFINS', emUso, transaction);
		const linhas = await b.consultar(`SELECT ANO, MES, SITUACAO FROM ${PRI()}.sped_contrib_geracao WHERE RAIZ_CNPJ = :raiz AND SITUACAO IN ('PROCESSANDO', 'TRANSMITIDA')`, { raiz: g.raiz }, transaction);
		const andamento = linhas.find((l) => l.SITUACAO === 'PROCESSANDO');
		if (andamento) throw emUso(`O SPED PIS/COFINS de ${mesAno(andamento.ANO, andamento.MES)} ainda está sendo gerado para este CNPJ. Aguarde o aviso no sino: cada mês parte do saldo de créditos do anterior.`);
		if (g.finalidade === 'ORIGINAL' && linhas.some((l) => l.SITUACAO === 'TRANSMITIDA' && Number(l.ANO) === g.ano && Number(l.MES) === g.mes)) {
			throw emUso(`O SPED PIS/COFINS de ${mesAno(g.ano, g.mes)} já foi transmitido: para corrigir, gere uma retificadora.`);
		}
		return b.inserir(`INSERT INTO ${PRI()}.sped_contrib_geracao (RAIZ_CNPJ, FILIAL, ANO, MES, DT_INI, DT_FIN, FINALIDADE, RECIBO_ANTERIOR, COD_VER, OPCOES, ID_USUARIO, DATA_INICIO)
			VALUES (:raiz, :filial, :ano, :mes, :dtIni, :dtFin, :finalidade, :recibo, :codVer, :opcoes, :usuario, NOW())`,
		{ raiz: g.raiz, filial: g.filial, ano: g.ano, mes: g.mes, dtIni: g.dtIni, dtFin: g.dtFin, finalidade: g.finalidade, recibo: g.reciboAnterior || null, codVer: g.codVer, opcoes: JSON.stringify(g.opcoes || {}), usuario: g.usuario || null }, transaction);
	});
}

/**
 * Conclui com o arquivo gravado e fecha o saldo de créditos do mês. r = { arquivo, nome, conteudo (Buffer), linhas, regime, pis, cofins, totais, saldos }.
 * Devolve { regerar }: o primeiro mês posterior já fechado ('AAAA-MM-01'), que partiu do saldo antigo, ou null.
 */
async function concluir(g, r) {
	return b.emTransacao(null, async (transaction) => {
		const { regerar } = await fecharSaldos({ raiz: g.raiz, competencia: competencia(g.dtIni), idGeracao: g.id, idUsuario: g.usuario || null }, r.saldos, transaction);
		await b.executar(`UPDATE ${PRI()}.sped_contrib_geracao SET SITUACAO = 'CONCLUIDA', DATA_FIM = NOW(), ARQUIVO = :arquivo, NOME_ARQUIVO = :nome, TAMANHO_ARQUIVO = :tamanho, SHA256 = :hash,
			QTD_LINHAS = :linhas, REGIME = :regime, VALOR_PIS = :pis, VALOR_COFINS = :cofins, TOTAIS = :totais WHERE ID = :id AND SITUACAO = 'PROCESSANDO'`,
		{ id: g.id, arquivo: r.arquivo, nome: r.nome, tamanho: r.conteudo.length, hash: crypto.createHash('sha256').update(r.conteudo).digest('hex'), linhas: r.linhas, regime: r.regime, pis: r.pis, cofins: r.cofins,
			totais: JSON.stringify({ ...r.totais, regerar }) }, transaction);
		return { regerar };
	});
}

/** Encerra com erro. detalhe = { mensagem, bloqueios?, avisos? }. */
const falhar = (id, detalhe) => b.executar(`UPDATE ${PRI()}.sped_contrib_geracao SET SITUACAO = 'ERRO', DATA_FIM = NOW(), MENSAGEM_ERRO = :mensagem WHERE ID = :id AND SITUACAO = 'PROCESSANDO'`, { id, mensagem: JSON.stringify(detalhe) });

/** Arquivo com o estoque de abertura da CBS: ele não pode ter mudado depois da geração, e não reabre mais. Devolve o código ou null. */
async function transmitirEstoque(g, data, transaction) {
	const gerado = (g.TOTAIS && g.TOTAIS.estoque) || null;
	if (!gerado) return null;
	const [e] = await b.consultar(`SELECT ID, SITUACAO, DATE_FORMAT(DATA_FECHAMENTO, '%Y-%m-%d %H:%i:%s') FECHADO_EM FROM ${PRI()}.sped_contrib_estoque WHERE ID = :id FOR UPDATE`, { id: gerado.id }, transaction);
	if (!e || e.SITUACAO !== 'FECHADO' || e.FECHADO_EM !== gerado.fechado_em) throw emUso('O estoque de abertura da CBS foi reaberto depois deste arquivo. Feche o estoque e gere o arquivo de novo.');
	await b.executar(`UPDATE ${PRI()}.sped_contrib_estoque SET DATA_TRANSMISSAO = IFNULL(DATA_TRANSMISSAO, :data) WHERE ID = :id`, { id: gerado.id, data }, transaction);
	return gerado.id;
}

/** Marca a geração concluída como transmitida. dados = { data 'AAAA-MM-DD', recibo }. Devolve { antes, depois, estoque }. */
async function marcarTransmitida(id, dados = {}) {
	const data = String(dados.data || '').trim();
	const recibo = lerRecibo(dados.recibo);
	const d = new Date(`${data}T00:00:00Z`);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== data) throw new ErroSpedContrib('invalido', 'Informe a data da transmissão.');
	return b.emTransacao(null, async (transaction) => {
		const antes = await ler(id, transaction);
		if (!antes) throw new ErroSpedContrib('nao_encontrado', 'Geração não encontrada.');
		if (antes.SITUACAO !== 'CONCLUIDA') throw emUso(antes.SITUACAO === 'TRANSMITIDA' ? 'Este arquivo já está marcado como transmitido.' : 'Só um arquivo concluído pode ser marcado como transmitido.');
		const estoque = await transmitirEstoque(antes, data, transaction);
		await b.executar(`UPDATE ${PRI()}.sped_contrib_geracao SET SITUACAO = 'TRANSMITIDA', DATA_TRANSMISSAO = :data, RECIBO = :recibo WHERE ID = :id`, { id: Number(id), data, recibo: recibo || null }, transaction);
		return { antes, depois: { ...antes, SITUACAO: 'TRANSMITIDA', DATA_TRANSMISSAO: data, RECIBO: recibo || null }, estoque };
	});
}

module.exports = { SITUACOES, FINALIDADES, REGIMES, abrir, concluir, falhar, ler, doMes, ultima, marcarTransmitida, lerRecibo, mesAno };
