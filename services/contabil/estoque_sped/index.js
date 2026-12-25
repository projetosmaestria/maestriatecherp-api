const b = require('../../fiscal/dfe/banco');
const auditoria = require('../../../utils/auditoria');
const filiais = require('../../../utils/filiais_usuario');
const leitura = require('./leitura');
const { n, montarSaldos, compararSaldos, chave } = require('./regras');
const { lerProducao } = require('./leitura_producao');
const { LEIAUTES_PRODUCAO, montarProducao } = require('./producao');
const trava = require('../fechamento_fiscal/trava');

/*
 * Estoque do bloco K: apuração do mês por empresa, sem HTTP (docs/sped_fiscal/bloco_k.md).
 *   apurar   grava o saldo de cada produto no fim do mês (K200) e as diferenças nos meses já transmitidos (K280);
 *            com o leiaute simplificado ou completo da empresa, também a produção do mês (K230 e K235, producao.js);
 *   incluir  escolhe as diferenças que vão no arquivo;
 *   fechar   trava o mês, o único que o SPED Fiscal lê; reabrir desfaz, se o arquivo com ele não foi transmitido.
 * O mês é refeito por inteiro numa transação só. Saldo negativo é gravado, mas não vai no arquivo.
 */

const { PRI } = leitura;
const LOTE = 1000;
const MESES_CORRECAO = 12;
const NAO_LIBERADA = 'Empresa não encontrada ou não liberada para você.';
const ORIGENS = { MOVIMENTOS: 'Estoque com todos os movimentos', INVENTARIO: 'Inventário encerrado' };

/** tipo: 'invalido' (422) | 'nao_encontrado' (404) | 'em_uso' (409). */
class ErroEstoqueSped extends Error {
	constructor(tipo, mensagem) {
		super(mensagem);
		this.tipo = tipo;
	}
}
const p2 = (v) => String(v).padStart(2, '0');
const mesAno = (a) => `${p2(a.MES)}/${a.ANO}`;
const fimDoMes = (ano, mes) => `${ano}-${p2(mes)}-${p2(new Date(Date.UTC(ano, mes, 0)).getUTCDate())}`;
const dataBr = (iso) => iso.split('-').reverse().join('/');
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const usuario = (req) => Number(req.userId) || null;
const numeroMes = (a) => n(a.ANO) * 12 + n(a.MES);

function lerPedido(corpo) {
	const ano = Number(corpo.ano);
	const mes = Number(corpo.mes);
	if (!Number.isInteger(ano) || ano < 2009 || ano > 2100 || !Number.isInteger(mes) || mes < 1 || mes > 12) throw new ErroEstoqueSped('invalido', 'Informe o mês e o ano da apuração.');
	const origem = String(corpo.origem || 'MOVIMENTOS').trim().toUpperCase();
	if (!ORIGENS[origem]) throw new ErroEstoqueSped('invalido', 'Escolha a origem do saldo.');
	const fim = fimDoMes(ano, mes);
	if (fim >= hoje()) throw new ErroEstoqueSped('invalido', `O mês ${p2(mes)}/${ano} ainda não terminou: o saldo é o do último dia do mês.`);
	return { ano, mes, origem, fim };
}

async function inserirVarios(tabela, linhas, transaction) {
	if (!linhas.length) return;
	const colunas = Object.keys(linhas[0]);
	for (let i = 0; i < linhas.length; i += LOTE) {
		const valores = {};
		const sql = linhas.slice(i, i + LOTE).map((l, j) => `(${colunas.map((c) => { valores[`${c}_${j}`] = l[c]; return `:${c}_${j}`; }).join(', ')})`).join(', ');
		await b.executar(`INSERT INTO ${PRI}.${tabela} (${colunas.join(', ')}) VALUES ${sql}`, valores, transaction);
	}
}

const apuracoesDaEmpresa = (filial, transaction) => b.consultar(`SELECT * FROM ${PRI}.sped_estoque_apuracao WHERE FILIAL = :filial ORDER BY ANO, MES FOR UPDATE`, { filial }, transaction);

const ROTULOS = { SITUACAO: 'Situação', ORIGEM: 'Origem do saldo', INVENTARIO: 'Inventário', ITENS: 'Saldos no arquivo', NEGATIVOS: 'Saldos negativos', TERCEIROS: 'Saldos com terceiros', CORRECOES: 'Diferenças em meses transmitidos', INCLUIDAS: 'Correções no arquivo', LEIAUTE: 'Leiaute', PRODUCOES: 'Ordens no arquivo', PRODUCOES_FORA: 'Ordens fora do arquivo', RECLASSIFICACAO: 'Reclassificação de produto' };
const LEIAUTES = { SALDOS: 'Só os saldos de estoque', SIMPLIFICADO: 'Simplificado', COMPLETO: 'Completo' };
const resumo = (a) => (a ? Object.fromEntries(Object.keys(ROTULOS).filter((c) => a[c] !== undefined).map((c) => [c, c === 'ORIGEM' ? ORIGENS[a[c]] : c === 'LEIAUTE' ? LEIAUTES[a[c]] : a[c]])) : null);
const registrar = (req, id, antes, depois) => auditoria.registrar(req, { tabela: 'sped_estoque_apuracao', entidade: 'Estoque do bloco K', registroId: id, acao: antes ? 'A' : 'I', antes, depois, rotulos: ROTULOS });

/* ------------------------------------------------------------------ apuração */

const formatarSaldo = (l) => ({ produto: n(l.produto), tipo_estoque: l.tipo_estoque, participante: l.participante, quantidade: n(l.quantidade) });

/** Diferenças nos meses já transmitidos (até 12 meses antes), apurados pelos movimentos. */
async function buscarCorrecoes({ filial, m, meses, estoques, movimentos, tipos }, transaction) {
	const saida = [];
	for (const a of meses) {
		const data = fimDoMes(a.ANO, a.MES);
		// O que já foi declarado: o K200 do mês e as correções dele levadas nos meses seguintes já fechados
		const informados = [
			...await b.consultar(`SELECT PRODUTO produto, TIPO_ESTOQUE tipo_estoque, PARTICIPANTE participante, QUANTIDADE quantidade FROM ${PRI}.sped_estoque_saldo WHERE ID_APURACAO = :id AND QUANTIDADE > 0`, { id: a.ID }, transaction),
			...await b.consultar(`SELECT c.PRODUTO produto, c.TIPO_ESTOQUE tipo_estoque, c.PARTICIPANTE participante, c.QUANTIDADE_ATUAL - c.QUANTIDADE_INFORMADA quantidade FROM ${PRI}.sped_estoque_correcao c
				JOIN ${PRI}.sped_estoque_apuracao ap ON ap.ID = c.ID_APURACAO
				WHERE ap.FILIAL = :filial AND ap.SITUACAO = 'FECHADA' AND ap.ANO * 100 + ap.MES < :mes AND c.DATA_ESTOQUE = :data AND c.INCLUIR = 'S'`, { filial, mes: m.ano * 100 + m.mes, data }, transaction),
		].map(formatarSaldo);
		const atuais = montarSaldos({ proprios: estoques.get(data), movimentos: movimentos.filter((x) => x.data <= data), tipos });
		saida.push(...compararSaldos(informados, atuais, tipos).map((l) => ({ ...l, data })));
	}
	return saida;
}
const mesesTransmitidos = (lista, m, ids) => lista.filter((a) => ids.has(n(a.ID)) && a.SITUACAO === 'FECHADA' && a.ORIGEM === 'MOVIMENTOS'
	&& numeroMes(a) < m.ano * 12 + m.mes && numeroMes(a) >= m.ano * 12 + m.mes - MESES_CORRECAO);

function montarAvisos({ origem, proprios, maquinas, semEmpresa, correcoes, inventarioCodigo }) {
	const avisos = [];
	const paradas = [...maquinas].filter((p) => n(proprios.get(p)) > 0);
	if (paradas.length) avisos.push(`${paradas.length} produto(s) do tipo Máquina/Ferramenta com estoque ficaram de fora. Se algum for insumo ou mercadoria, informe o "Tipo no SPED" no cadastro dele e apure de novo.`);
	if (semEmpresa) avisos.push(`${semEmpresa} acerto(s) de mercadoria em poder de terceiros não têm nota nem empresa e ficaram de fora.`);
	if (origem === 'INVENTARIO') avisos.push(`O estoque próprio é o do inventário ${inventarioCodigo}: confira se ele tem todos os produtos do bloco K.`);
	if (correcoes) avisos.push(`${correcoes} saldo(s) de meses já transmitidos mudaram depois do envio. Escolha, no quadro Correções, os que vão neste arquivo.`);
	return avisos;
}

/** Regrava a produção do mês (K230) e o consumo dela (K235). O consumo cai junto com a ordem. */
async function gravarProducao(id, producoes, transaction) {
	await b.executar(`DELETE FROM ${PRI}.sped_estoque_producao WHERE ID_APURACAO = :id`, { id }, transaction);
	await inserirVarios('sped_estoque_producao', producoes.map((p) => ({
		ID_APURACAO: id, ORIGEM: p.origem, DOCUMENTO: p.documento, PRODUTO: p.produto, TIPO_ITEM: p.tipo_item, DATA_INICIO: p.inicio, DATA_CONCLUSAO: p.fim, QUANTIDADE: p.quantidade, MOTIVO: p.motivo,
	})), transaction);
	if (!producoes.some((p) => p.consumos.length)) return;
	const gravadas = await b.consultar(`SELECT ID id, DOCUMENTO documento, PRODUTO produto FROM ${PRI}.sped_estoque_producao WHERE ID_APURACAO = :id`, { id }, transaction);
	const ids = new Map(gravadas.map((g) => [`${g.documento}|${g.produto}`, n(g.id)]));
	await inserirVarios('sped_estoque_consumo', producoes.flatMap((p) => p.consumos.map((c) => ({
		ID_PRODUCAO: ids.get(`${p.documento}|${p.produto}`), DATA: c.data, PRODUTO: c.produto, TIPO_ITEM: c.tipo_item, QUANTIDADE: c.quantidade,
	}))), transaction);
}

const exigirAberto = (filial, mes, acao, transaction) => trava.exigirAberto([{ filial, mes }], acao, (m) => new ErroEstoqueSped('em_uso', m), transaction);

async function apurar(req, corpo = {}) {
	const m = lerPedido(corpo);
	const filial = Number(corpo.filial);
	if (!(filial > 0) || !(await filiais.liberada(req, filial))) throw new ErroEstoqueSped('nao_encontrado', NAO_LIBERADA);
	const saida = await b.emTransacao(null, async (transaction) => {
		const empresa = await leitura.lerEmpresa(filial, transaction);
		if (!empresa) throw new ErroEstoqueSped('nao_encontrado', NAO_LIBERADA);
		await exigirAberto(filial, m.fim, 'apurar o estoque do bloco K', transaction);
		if (empresa.simples) throw new ErroEstoqueSped('invalido', 'A empresa é do Simples Nacional e está dispensada do bloco K.');
		const lista = await apuracoesDaEmpresa(filial, transaction);
		const atual = lista.find((a) => a.ANO === m.ano && a.MES === m.mes);
		if (atual && atual.SITUACAO === 'FECHADA') throw new ErroEstoqueSped('em_uso', `O mês ${mesAno(atual)} está fechado. Reabra para apurar de novo.`);

		const inventario = m.origem === 'INVENTARIO' ? await leitura.lerInventario(filial, m.fim, transaction) : null;
		if (m.origem === 'INVENTARIO' && !inventario) throw new ErroEstoqueSped('invalido', `Não há inventário encerrado desta empresa com a data final ${dataBr(m.fim)}. Encerre-o em Contábil e Escrita > Inventários ou use o estoque com os movimentos.`);
		const { tipos, maquinas } = await leitura.lerProdutos(transaction);
		const { movimentos, semEmpresa } = await leitura.lerTerceiros(filial, m.fim, transaction);
		const meses = mesesTransmitidos(lista, m, await leitura.transmitidas(filial, transaction));
		const datas = [...meses.map((a) => fimDoMes(a.ANO, a.MES)), ...(inventario ? [] : [m.fim])];
		const estoques = datas.length ? await leitura.lerEstoques(filial, datas, transaction) : new Map();
		const proprios = inventario ? inventario.itens : estoques.get(m.fim);
		const saldos = montarSaldos({ proprios, movimentos, tipos, ajustar: !inventario });
		const correcoes = meses.length ? await buscarCorrecoes({ filial, m, meses, estoques, movimentos, tipos }, transaction) : [];

		const leiaute = LEIAUTES_PRODUCAO.includes(empresa.leiaute) ? empresa.leiaute : 'SALDOS';
		const ini = `${m.fim.slice(0, 8)}01`;
		const { producoes, avisos: avisosProducao } = leiaute === 'SALDOS' ? { producoes: [], avisos: [] }
			: montarProducao({ ...await lerProducao(filial, ini, m.fim, transaction), tipos, ini, fim: m.fim, leiaute });

		const positivos = saldos.filter((s) => s.quantidade > 0);
		const avisos = montarAvisos({ origem: m.origem, proprios, maquinas, semEmpresa, correcoes: correcoes.length, inventarioCodigo: inventario && inventario.codigo }).concat(avisosProducao);
		const valores = {
			ORIGEM: m.origem, INVENTARIO: inventario ? inventario.codigo : null, SITUACAO: 'ABERTA', ITENS: positivos.length, NEGATIVOS: saldos.length - positivos.length,
			TERCEIROS: positivos.filter((s) => s.tipo_estoque !== 'PROPRIO').length, CORRECOES: correcoes.length,
			LEIAUTE: leiaute, PRODUCOES: producoes.filter((p) => !p.motivo).length, PRODUCOES_FORA: producoes.filter((p) => p.motivo).length, AVISOS: JSON.stringify(avisos), ID_USUARIO: usuario(req), DATA_APURACAO: new Date(),
		};
		let id = atual ? n(atual.ID) : 0;
		const marcadas = new Set();
		if (id) {
			const antigas = await b.consultar(`SELECT ${leitura.dataSql('DATA_ESTOQUE')} data, PRODUTO produto, TIPO_ESTOQUE tipo_estoque, PARTICIPANTE participante FROM ${PRI}.sped_estoque_correcao WHERE ID_APURACAO = :id AND INCLUIR = 'S'`, { id }, transaction);
			antigas.forEach((c) => marcadas.add(`${c.data}|${chave(c)}`));
			for (const t of ['sped_estoque_saldo', 'sped_estoque_correcao']) await b.executar(`DELETE FROM ${PRI}.${t} WHERE ID_APURACAO = :id`, { id }, transaction);
			await b.executar(`UPDATE ${PRI}.sped_estoque_apuracao SET ${Object.keys(valores).map((c) => `${c} = :${c}`).join(', ')} WHERE ID = :id`, { ...valores, id }, transaction);
		} else {
			const linha = { FILIAL: filial, ANO: m.ano, MES: m.mes, ...valores };
			id = await b.inserir(`INSERT INTO ${PRI}.sped_estoque_apuracao (${Object.keys(linha).join(', ')}) VALUES (${Object.keys(linha).map((c) => `:${c}`).join(', ')})`, linha, transaction);
		}
		await gravarProducao(id, producoes, transaction);
		await inserirVarios('sped_estoque_saldo', saldos.map((s) => ({ ID_APURACAO: id, PRODUTO: s.produto, TIPO_ITEM: s.tipo_item, TIPO_ESTOQUE: s.tipo_estoque, PARTICIPANTE: s.participante, QUANTIDADE: s.quantidade })), transaction);
		await inserirVarios('sped_estoque_correcao', correcoes.map((c) => ({
			ID_APURACAO: id, DATA_ESTOQUE: c.data, PRODUTO: c.produto, TIPO_ITEM: c.tipo_item, TIPO_ESTOQUE: c.tipo_estoque, PARTICIPANTE: c.participante,
			QUANTIDADE_INFORMADA: c.informada, QUANTIDADE_ATUAL: c.atual, INCLUIR: marcadas.has(`${c.data}|${chave(c)}`) ? 'S' : 'N',
		})), transaction);
		return { id, antes: resumo(atual), depois: resumo({ ...atual, ...valores }), resultado: { id, filial, ano: m.ano, mes: m.mes, ...valores, avisos } };
	});
	await registrar(req, saida.id, saida.antes, saida.depois);
	return saida.resultado;
}

/* ------------------------------------------------------------------ correções, fechamento */

/** Trava a apuração, confere a empresa e grava o que `preparar` devolver. */
async function mudar(req, id, preparar) {
	const saida = await b.emTransacao(null, async (transaction) => {
		const [atual] = await b.consultar(`SELECT * FROM ${PRI}.sped_estoque_apuracao WHERE ID = :id FOR UPDATE`, { id: Number(id) || 0 }, transaction);
		if (!atual || !(await filiais.liberada(req, Number(atual.FILIAL)))) throw new ErroEstoqueSped('nao_encontrado', 'Apuração não encontrada ou de empresa não liberada para você.');
		await exigirAberto(atual.FILIAL, `${atual.ANO}-${p2(atual.MES)}`, 'mudar o estoque do bloco K', transaction);
		const { novo = {}, antes = {}, depois = {} } = await preparar(atual, transaction);
		if (Object.keys(novo).length) await b.executar(`UPDATE ${PRI}.sped_estoque_apuracao SET ${Object.keys(novo).map((c) => `${c} = :${c}`).join(', ')} WHERE ID = :id`, { ...novo, id: atual.ID }, transaction);
		return { antes: resumo({ ...atual, ...antes }), depois: resumo({ ...atual, ...novo, ...depois }) };
	});
	await registrar(req, Number(id), saida.antes, saida.depois);
	return saida.depois;
}

/** corpo = { incluir: 'S' | 'N', correcoes: [ids] ou todas: true }. */
const incluir = (req, id, corpo = {}) => mudar(req, id, async (atual, transaction) => {
	if (atual.SITUACAO === 'FECHADA') throw new ErroEstoqueSped('em_uso', `O mês ${mesAno(atual)} está fechado. Reabra para mudar as correções.`);
	if (!['S', 'N'].includes(corpo.incluir)) throw new ErroEstoqueSped('invalido', 'Informe se as correções entram ou saem do arquivo.');
	const ids = [...new Set((Array.isArray(corpo.correcoes) ? corpo.correcoes : []).map(Number).filter((x) => x > 0))];
	if (corpo.todas !== true && !ids.length) throw new ErroEstoqueSped('invalido', 'Escolha as correções.');
	const contar = async () => n((await b.consultar(`SELECT COUNT(*) total FROM ${PRI}.sped_estoque_correcao WHERE ID_APURACAO = :id AND INCLUIR = 'S'`, { id: atual.ID }, transaction))[0].total);
	const antes = await contar();
	await b.executar(`UPDATE ${PRI}.sped_estoque_correcao SET INCLUIR = :incluir WHERE ID_APURACAO = :id${corpo.todas === true ? '' : ' AND ID IN (:ids)'}`, { incluir: corpo.incluir, id: atual.ID, ids }, transaction);
	return { antes: { INCLUIDAS: antes }, depois: { INCLUIDAS: await contar() } };
});

const fechar = (req, id) => mudar(req, id, async (atual) => {
	if (atual.SITUACAO === 'FECHADA') throw new ErroEstoqueSped('em_uso', `O mês ${mesAno(atual)} já está fechado.`);
	return { novo: { SITUACAO: 'FECHADA', ID_USUARIO_FECHAMENTO: usuario(req), DATA_FECHAMENTO: new Date() } };
});

const reabrir = (req, id) => mudar(req, id, async (atual, transaction) => {
	if (atual.SITUACAO !== 'FECHADA') throw new ErroEstoqueSped('em_uso', `O mês ${mesAno(atual)} não está fechado.`);
	if ((await leitura.transmitidas(Number(atual.FILIAL), transaction)).has(n(atual.ID))) {
		throw new ErroEstoqueSped('em_uso', `O SPED Fiscal de ${mesAno(atual)} já foi transmitido com este estoque. A diferença vai como correção no mês seguinte.`);
	}
	return { novo: { SITUACAO: 'ABERTA', ID_USUARIO_FECHAMENTO: null, DATA_FECHAMENTO: null } };
});

module.exports = { ErroEstoqueSped, ORIGENS, LEIAUTES, mudar, mesAno, apurar, incluir, fechar, reabrir, lerPedido, fimDoMes, mesesTransmitidos };
