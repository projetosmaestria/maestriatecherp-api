const crypto = require('crypto');
const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Parâmetros > Status da ordem de serviço (SAX desktop: _Shared/uFrmParametroStatusOrdemServico.pas): matriz de
 * transições entre status, sem HTTP. Cada par (status atual -> próximo status) em movimento_status_ordem_servico
 * libera a troca na OS; no desktop (VENDAS/ORCAMENTOS.pas), a troca fora da matriz exige a permissão 395.05.
 *   - os status vêm de cad_status (todos, como o desktop; os inativos aparecem marcados);
 *   - a matriz é gravada inteira numa transação (o desktop apagava tudo e gravava par a par, sem transação: um erro
 *     no meio deixava a empresa sem regras);
 *   - tudo é pelo código do status (o desktop montava as colunas pela descrição e quebrava com nomes repetidos);
 *   - a assinatura da matriz lida acompanha a gravação: se outra pessoa gravou no meio, nada é gravado (conflito);
 *   - banco sem as tabelas responde com aviso claro, sem criar nada.
 * As regras quebradas viram ErroStatusOrdemServico com o tipo do problema.
 */

/** Regra não atendida. tipo: 'invalido' | 'conflito' | 'sem_tabela'. */
class ErroStatusOrdemServico extends Error {
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const SEM_TABELA = 'O banco desta empresa não tem a parametrização de status da ordem de serviço. Atualize o banco pelo MaestriaTech desktop e tente de novo.';
const MAX_PARES = 10000;

const consultar = (sql, replacements) => publico.query(sql, { replacements, type: QueryTypes.SELECT });

const estruturaCache = bancoEmpresa.porEmpresa(() => ({}));
async function estrutura() {
	const cache = estruturaCache();
	if (cache.tabelas === undefined) {
		const [movimento, status] = await Promise.all([consultar("SHOW TABLES LIKE 'movimento_status_ordem_servico'"), consultar("SHOW TABLES LIKE 'cad_status'")]);
		cache.tabelas = movimento.length > 0 && status.length > 0;
	}
	if (!cache.tabelas) throw new ErroStatusOrdemServico('sem_tabela', SEM_TABELA);
}

/** Pares únicos e ordenados ("de>para"), base da comparação e da assinatura. */
const chave = (de, para) => `${de}>${para}`;
const assinaturaDe = (pares) => crypto.createHash('sha1').update([...pares].sort().join(',')).digest('hex').slice(0, 16);

/** Status (com cor e situação) e os pares gravados. */
async function lerTudo() {
	await estrutura();
	const [status, linhas] = await Promise.all([
		consultar(`SELECT CODIGO codigo, TRIM(DESCRICAO) descricao, IFNULL(COR, 0) cor, IF(IFNULL(SITUACAO, 'True') = 'False', 'N', 'S') ativo, ORDEM ordem
			FROM cad_status ORDER BY IFNULL(ORDEM, 999), DESCRICAO, CODIGO`),
		consultar('SELECT DISTINCT STATUS_ID de, STATUS_PROXIMO_ID para FROM movimento_status_ordem_servico WHERE STATUS_ID IS NOT NULL AND STATUS_PROXIMO_ID IS NOT NULL'),
	]);
	const codigos = new Set(status.map((s) => Number(s.codigo)));
	// Pares de status que não existem mais ficam fora (o desktop também não os mostrava)
	const pares = new Set(linhas.filter((l) => codigos.has(Number(l.de)) && codigos.has(Number(l.para))).map((l) => chave(Number(l.de), Number(l.para))));
	return { status: status.map((s) => ({ ...s, codigo: Number(s.codigo), cor: Number(s.cor) || 0 })), pares };
}

/** Matriz no formato da tela: status e, para cada um, os códigos dos próximos status; mais a assinatura. */
async function ler() {
	const { status, pares } = await lerTudo();
	const transicoes = Object.fromEntries(status.map((s) => [s.codigo, []]));
	for (const par of pares) {
		const [de, para] = par.split('>').map(Number);
		transicoes[de].push(para);
	}
	return { status, transicoes, assinatura: assinaturaDe(pares), total: pares.size };
}

/** Lê o corpo { transicoes: { "<status>": [<próximos>] }, assinatura } e devolve os pares, ou os problemas. */
function lerPares(corpo, codigos) {
	const problemas = [];
	const pares = new Set();
	const transicoes = corpo && typeof corpo.transicoes === 'object' && !Array.isArray(corpo.transicoes) ? corpo.transicoes : null;
	if (!transicoes) return { pares, problemas: ['Envie as transições no formato { status: [próximos status] }.'] };
	const desconhecidos = new Set();
	for (const [deTexto, lista] of Object.entries(transicoes)) {
		const de = Number(deTexto);
		if (!codigos.has(de)) { desconhecidos.add(deTexto); continue; }
		for (const item of Array.isArray(lista) ? lista : []) {
			const para = Number(item);
			if (!codigos.has(para)) desconhecidos.add(String(item));
			else pares.add(chave(de, para));
		}
	}
	if (desconhecidos.size) problemas.push(`Status não encontrado(s): ${[...desconhecidos].slice(0, 10).join(', ')}. Recarregue a tela.`);
	if (pares.size > MAX_PARES) problemas.push(`A matriz deve ter até ${MAX_PARES} transições.`);
	return { pares, problemas };
}

/** Próximos status de cada status, por descrição (para o log): { "ABERTO (27)": "APROVADO; PRONTO" }. */
function porStatus(status, pares) {
	const nomes = new Map(status.map((s) => [s.codigo, s.descricao]));
	const resultado = {};
	for (const s of status) {
		const proximos = [...pares].filter((p) => p.startsWith(`${s.codigo}>`)).map((p) => nomes.get(Number(p.split('>')[1]))).sort();
		resultado[`${s.descricao} (${s.codigo})`] = proximos.join('; ');
	}
	return resultado;
}

/**
 * Grava a matriz inteira (transação). Devolve { alterou, incluidas, retiradas, antes, depois, matriz } — antes e depois
 * por status, para o log. Sem diferença, nada é gravado.
 */
async function gravar(corpo) {
	const { status, pares: atuais } = await lerTudo();
	if (corpo && corpo.assinatura && corpo.assinatura !== assinaturaDe(atuais)) {
		throw new ErroStatusOrdemServico('conflito', 'A parametrização foi alterada por outra pessoa enquanto você editava. Nada foi gravado: recarregue a tela e refaça as alterações.');
	}
	const { pares, problemas } = lerPares(corpo, new Set(status.map((s) => s.codigo)));
	if (problemas.length) throw new ErroStatusOrdemServico('invalido', problemas.join(' '), { erros: problemas });

	const incluidas = [...pares].filter((p) => !atuais.has(p)).length;
	const retiradas = [...atuais].filter((p) => !pares.has(p)).length;
	const antes = porStatus(status, atuais);
	const depois = porStatus(status, pares);
	if (!incluidas && !retiradas) return { alterou: false, incluidas, retiradas, antes, depois, matriz: await ler() };

	await publico.transaction(async (transaction) => {
		await publico.query('DELETE FROM movimento_status_ordem_servico', { transaction });
		const lista = [...pares].map((p) => p.split('>').map(Number));
		// Em blocos, para não montar um INSERT gigante
		for (let i = 0; i < lista.length; i += 500) {
			const bloco = lista.slice(i, i + 500);
			const replacements = {};
			const valores = bloco.map(([de, para], j) => { replacements[`d${j}`] = de; replacements[`p${j}`] = para; return `(:d${j}, :p${j})`; });
			await publico.query(`INSERT INTO movimento_status_ordem_servico (STATUS_ID, STATUS_PROXIMO_ID) VALUES ${valores.join(', ')}`, { replacements, transaction });
		}
	});
	return { alterou: true, incluidas, retiradas, antes, depois, matriz: await ler() };
}

module.exports = { ErroStatusOrdemServico, ler, gravar, lerPares, assinaturaDe };
