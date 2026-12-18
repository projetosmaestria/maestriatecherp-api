const c = require('./comum');

/*
 * Editora > Cadastro > Tipo de periódico (SAX desktop: EDITORA/View/untTipoPeriodico.pas e Model/claTipoPeriodico.pas,
 * permissão 401). Tabela principal.editora_tipoperiodico: periodico (nome, único, 50), dataInicio e observacoes (blob,
 * lido como utf8 como no desktop). Usado por editora_periodico.id_tipoPeriodico (chave estrangeira do desktop).
 *
 * Diferenças de propósito em relação ao desktop:
 *   - o nome repetido é avisado antes de gravar, sem diferenciar maiúsculas de minúsculas (o desktop dependia do
 *     índice único e mostrava o erro do MySQL);
 *   - a exclusão confere o uso: tipo com periódicos não é excluído (409), em vez do erro da chave estrangeira.
 */

const LIMITES = { nome: 50, observacoes: 5000 };
const DATA = (col) => `IF(${col} > '1900-01-01', DATE_FORMAT(${col}, '%Y-%m-%d'), NULL)`;
const QTD_PERIODICOS = () => `(SELECT COUNT(*) FROM ${c.PRI()}.editora_periodico p WHERE p.id_tipoPeriodico = t.id)`;
const QTD_ATIVOS = () => `(SELECT COUNT(*) FROM ${c.PRI()}.editora_periodico p WHERE p.id_tipoPeriodico = t.id AND p.status = 1)`;
const OBS = "CONVERT(t.observacoes USING utf8)";

function campos() {
	return {
		codigo: { rotulo: 'Código', grupo: 'Tipo de periódico', tipo: 'numero', sql: 't.id' },
		nome: { rotulo: 'Tipo de periódico', grupo: 'Tipo de periódico', tipo: 'texto', sql: 't.periodico' },
		data_inicio: { rotulo: 'Data de início', grupo: 'Tipo de periódico', tipo: 'data', sql: DATA('t.dataInicio') },
		observacoes: { rotulo: 'Observações', grupo: 'Tipo de periódico', tipo: 'texto', sql: `IFNULL(${OBS}, '')` },
		qtd_periodicos: { rotulo: 'Quantidade de periódicos', grupo: 'Uso', tipo: 'numero', sql: QTD_PERIODICOS() },
		qtd_periodicos_ativos: { rotulo: 'Quantidade de periódicos ativos', grupo: 'Uso', tipo: 'numero', sql: QTD_ATIVOS() },
	};
}

/* Colunas da grid: as padrão reproduzem a grid do desktop (código, tipo, data de início) mais o uso. */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Tipo de periódico', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		nome: { rotulo: 'Tipo de periódico', grupo: 'Tipo de periódico', tipo: 'tipo_periodico', padrao: true, fixa: true, dado: 'nome', ordem: 'nome' },
		data_inicio: { rotulo: 'Início', grupo: 'Tipo de periódico', tipo: 'data', padrao: true, dado: 'data_inicio', ordem: 'data_inicio' },
		qtd_periodicos: { rotulo: 'Periódicos', grupo: 'Uso', tipo: 'numero', padrao: true, dado: 'qtd_periodicos', ordem: 'qtd_periodicos' },
		qtd_periodicos_ativos: { rotulo: 'Periódicos ativos', grupo: 'Uso', tipo: 'numero', sql: QTD_ATIVOS() },
		observacoes: { rotulo: 'Observações', grupo: 'Tipo de periódico', tipo: 'texto', dado: 'observacoes' },
	};
}

const ORDENACOES = { codigo: 't.id', nome: 't.periodico', data_inicio: 't.dataInicio', qtd_periodicos: 'qtd_periodicos' };

const ATALHOS = [
	{ nome: 'Sem periódicos', definicao: { op: 'E', itens: [{ campo: 'qtd_periodicos', operador: 'igual', valor: 0 }] } },
	{ nome: 'Sem data de início', definicao: { op: 'E', itens: [{ campo: 'data_inicio', operador: 'vazio' }] } },
];

const basico = (l) => ({
	codigo: Number(l.id), nome: l.periodico || '', data_inicio: l.data_inicio || '', observacoes: l.observacoes || '',
	qtd_periodicos: Number(l.qtd_periodicos) || 0,
});

const def = {
	alias: 't', busca: ['t.periodico'], campos, colunas, ORDENACOES, basico, ordemPadrao: 't.periodico, t.id',
	from: () => `${c.PRI()}.editora_tipoperiodico t`,
	select: () => `t.id, t.periodico, ${DATA('t.dataInicio')} AS data_inicio, ${OBS} AS observacoes, ${QTD_PERIODICOS()} AS qtd_periodicos`,
};

async function bruta(id, t = null, { travar = false } = {}) {
	const [l] = await c.b.consultar(`SELECT ${def.select()} FROM ${def.from()} WHERE t.id = :id ${travar ? 'FOR UPDATE' : ''}`, { id: Number(id) || 0 }, t);
	return l || null;
}

async function ler(id) {
	const l = await bruta(id);
	if (!l) return null;
	const periodicos = await c.b.consultar(`SELECT p.id, p.nomePeriodico AS nome, p.status FROM ${c.PRI()}.editora_periodico p
		WHERE p.id_tipoPeriodico = :id ORDER BY p.status DESC, p.nomePeriodico LIMIT 50`, { id: l.id });
	return { ...basico(l), periodicos: periodicos.map((p) => ({ codigo: Number(p.id), nome: p.nome || `Periódico ${p.id}`, ativo: Number(p.status) === 1 })) };
}

function normalizar(d = {}) {
	const problemas = [];
	const nome = c.texto(d.nome);
	const obs = String(d.observacoes ?? '').trim();
	if (!nome) problemas.push('Informe o tipo de periódico.');
	else if (nome.length > LIMITES.nome) problemas.push(`O tipo de periódico vai até ${LIMITES.nome} caracteres.`);
	const dataInicio = d.data_inicio ? c.data(d.data_inicio) : '';
	if (d.data_inicio && !dataInicio) problemas.push('A data de início não é válida.');
	if (obs.length > LIMITES.observacoes) problemas.push(`As observações vão até ${LIMITES.observacoes} caracteres.`);
	if (problemas.length) throw c.erro(422, problemas.join(' '), problemas);
	return { periodico: nome, dataInicio: dataInicio || null, observacoes: obs || null };
}

async function gravar(id, dados) {
	const col = normalizar(dados);
	return c.b.emTransacao(null, async (t) => {
		const gravado = id ? await bruta(id, t, { travar: true }) : null;
		if (id && !gravado) throw c.erro(404, `Tipo de periódico ${id} não encontrado.`);
		const outro = await c.repetido(t, 'editora_tipoperiodico', 'periodico', col.periodico, id);
		if (outro) throw c.erro(409, `Já existe o tipo de periódico ${outro}.`, { repetido: outro });
		let codigo = Number(id) || 0;
		if (gravado) {
			await c.b.executar(`UPDATE ${c.PRI()}.editora_tipoperiodico SET periodico = :periodico, dataInicio = :dataInicio, observacoes = :observacoes
				WHERE id = :codigo`, { ...col, codigo }, t);
		} else {
			codigo = Number(await c.b.inserir(`INSERT INTO ${c.PRI()}.editora_tipoperiodico (periodico, dataInicio, observacoes)
				VALUES (:periodico, :dataInicio, :observacoes)`, col, t));
		}
		return { antes: gravado ? basico(gravado) : null, depois: basico(await bruta(codigo, t)) };
	});
}

async function excluir(lista) {
	const ids = c.codigos(lista);
	if (!ids.length) throw c.erro(422, 'Escolha ao menos um tipo de periódico.');
	return c.b.emTransacao(null, async (t) => {
		const alvos = [];
		const problemas = [];
		for (const id of ids) {
			const l = await bruta(id, t, { travar: true });
			if (!l) throw c.erro(404, `Tipo de periódico ${id} não encontrado.`);
			if (Number(l.qtd_periodicos)) problemas.push(`${l.id} - ${l.periodico}: usado em ${l.qtd_periodicos} periódico(s).`);
			alvos.push(basico(l));
		}
		if (problemas.length) {
			throw c.erro(409, problemas.length === 1 ? `Não é possível excluir o tipo de periódico ${problemas[0]}` : 'Nenhum tipo de periódico foi excluído: alguns estão em uso.', problemas);
		}
		for (const a of alvos) await c.b.executar(`DELETE FROM ${c.PRI()}.editora_tipoperiodico WHERE id = :id`, { id: a.codigo }, t);
		return alvos;
	});
}

module.exports = {
	nome: 'tipo de periódico', campos, colunas, ATALHOS, LIMITES, opcoes: () => ({}),
	listar: (q, op) => c.listar(q, def, op), ler, gravar, excluir,
	ROTULOS: { nome: 'Tipo de periódico', data_inicio: 'Data de início', observacoes: 'Observações' },
	paraLog: (r) => (r ? { nome: r.nome, data_inicio: c.dataLog(r.data_inicio), observacoes: r.observacoes } : null),
	descricao: (r) => `${r.codigo} - ${r.nome}`,
};
