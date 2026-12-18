const c = require('./comum');

/*
 * Editora > Cadastro > Periodicidade (SAX desktop: EDITORA/View/untPeriodicidade.pas e Model/claPeriodicidade.pas,
 * permissão 402). Tabela principal.editora_periodicidade: periodicidade (nome, único, 50) e periodoDias (obrigatório).
 * Usada pelos periódicos, pelos planos de assinatura (editora_planos e editora_precosperiodico), pelos itens de
 * orçamento/contrato (pro_orca.Id_Periodicidade) e pelas tabelas de preço (publico.tab_precos.PERIODICIDADE).
 *
 * Diferenças de propósito em relação ao desktop:
 *   - nome repetido avisado antes de gravar, sem diferenciar maiúsculas de minúsculas;
 *   - período em dias de 1 a 99999 (a coluna é int(5); o desktop aceitava zero e negativo);
 *   - a exclusão confere todos os usos (409), em vez do erro da chave estrangeira ou de deixar códigos órfãos nas
 *     tabelas de preço e nos orçamentos, que não têm chave estrangeira.
 */

const LIMITES = { nome: 50, dias_min: 1, dias_max: 99999 };
const VINCULOS = [
	{ banco: 'principal', tabela: 'editora_periodico', coluna: 'id_periodicidade', rotulo: 'periódico(s)' },
	{ banco: 'principal', tabela: 'editora_precosperiodico', coluna: 'Id_Periodicidade', rotulo: 'plano(s) de assinatura de periódicos' },
	{ banco: 'principal', tabela: 'editora_planos', coluna: 'Id_Periodicidade', rotulo: 'plano(s) de assinatura' },
	{ banco: 'principal', tabela: 'pro_orca', coluna: 'Id_Periodicidade', rotulo: 'item(ns) de orçamento/contrato' },
	{ banco: 'publico', tabela: 'tab_precos', coluna: 'PERIODICIDADE', rotulo: 'tabela(s) de preço' },
];
const QTD_PERIODICOS = () => `(SELECT COUNT(*) FROM ${c.PRI()}.editora_periodico x WHERE x.id_periodicidade = p.id)`;
const QTD_TABELAS = () => `(SELECT COUNT(*) FROM ${c.PUB()}.tab_precos x WHERE x.PERIODICIDADE = p.id)`;

function campos() {
	return {
		codigo: { rotulo: 'Código', grupo: 'Periodicidade', tipo: 'numero', sql: 'p.id' },
		nome: { rotulo: 'Periodicidade', grupo: 'Periodicidade', tipo: 'texto', sql: 'p.periodicidade' },
		periodo_dias: { rotulo: 'Período em dias', grupo: 'Periodicidade', tipo: 'numero', sql: 'p.periodoDias' },
		qtd_periodicos: { rotulo: 'Quantidade de periódicos', grupo: 'Uso', tipo: 'numero', sql: QTD_PERIODICOS() },
		qtd_tabelas: { rotulo: 'Quantidade de tabelas de preço', grupo: 'Uso', tipo: 'numero', sql: QTD_TABELAS() },
	};
}

/* Colunas da grid: as padrão reproduzem a grid do desktop (código, periodicidade, período em dias) mais o uso. */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Periodicidade', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		nome: { rotulo: 'Periodicidade', grupo: 'Periodicidade', tipo: 'periodicidade', padrao: true, fixa: true, dado: 'nome', ordem: 'nome' },
		periodo_dias: { rotulo: 'Período (dias)', grupo: 'Periodicidade', tipo: 'numero', padrao: true, dado: 'periodo_dias', ordem: 'periodo_dias' },
		qtd_periodicos: { rotulo: 'Periódicos', grupo: 'Uso', tipo: 'numero', padrao: true, dado: 'qtd_periodicos', ordem: 'qtd_periodicos' },
		qtd_tabelas: { rotulo: 'Tabelas de preço', grupo: 'Uso', tipo: 'numero', sql: QTD_TABELAS() },
	};
}

const ORDENACOES = { codigo: 'p.id', nome: 'p.periodicidade', periodo_dias: 'p.periodoDias', qtd_periodicos: 'qtd_periodicos' };

const ATALHOS = [
	{ nome: 'Sem periódicos', definicao: { op: 'E', itens: [{ campo: 'qtd_periodicos', operador: 'igual', valor: 0 }] } },
	{ nome: 'Até 31 dias', definicao: { op: 'E', itens: [{ campo: 'periodo_dias', operador: 'menor_igual', valor: 31 }] } },
];

const basico = (l) => ({
	codigo: Number(l.id), nome: l.periodicidade || '', periodo_dias: Number(l.periodoDias) || 0, qtd_periodicos: Number(l.qtd_periodicos) || 0,
});

const def = {
	alias: 'p', busca: ['p.periodicidade'], campos, colunas, ORDENACOES, basico, ordemPadrao: 'p.periodoDias, p.periodicidade, p.id',
	from: () => `${c.PRI()}.editora_periodicidade p`,
	select: () => `p.id, p.periodicidade, p.periodoDias, ${QTD_PERIODICOS()} AS qtd_periodicos`,
};

async function bruta(id, t = null, { travar = false } = {}) {
	const [l] = await c.b.consultar(`SELECT ${def.select()} FROM ${def.from()} WHERE p.id = :id ${travar ? 'FOR UPDATE' : ''}`, { id: Number(id) || 0 }, t);
	return l || null;
}

async function ler(id) {
	const l = await bruta(id);
	if (!l) return null;
	return { ...basico(l), uso: await c.usos(VINCULOS, l.id) };
}

function normalizar(d = {}) {
	const problemas = [];
	const nome = c.texto(d.nome);
	if (!nome) problemas.push('Informe a periodicidade.');
	else if (nome.length > LIMITES.nome) problemas.push(`A periodicidade vai até ${LIMITES.nome} caracteres.`);
	const dias = c.inteiro(d.periodo_dias);
	if (dias === null) problemas.push('Informe o período em dias.');
	else if (Number.isNaN(dias) || dias < LIMITES.dias_min || dias > LIMITES.dias_max) problemas.push(`O período em dias vai de ${LIMITES.dias_min} a ${LIMITES.dias_max}.`);
	if (problemas.length) throw c.erro(422, problemas.join(' '), problemas);
	return { periodicidade: nome, periodoDias: dias };
}

async function gravar(id, dados) {
	const col = normalizar(dados);
	return c.b.emTransacao(null, async (t) => {
		const gravada = id ? await bruta(id, t, { travar: true }) : null;
		if (id && !gravada) throw c.erro(404, `Periodicidade ${id} não encontrada.`);
		const outra = await c.repetido(t, 'editora_periodicidade', 'periodicidade', col.periodicidade, id);
		if (outra) throw c.erro(409, `Já existe a periodicidade ${outra}.`, { repetido: outra });
		let codigo = Number(id) || 0;
		if (gravada) {
			await c.b.executar(`UPDATE ${c.PRI()}.editora_periodicidade SET periodicidade = :periodicidade, periodoDias = :periodoDias WHERE id = :codigo`, { ...col, codigo }, t);
		} else {
			codigo = Number(await c.b.inserir(`INSERT INTO ${c.PRI()}.editora_periodicidade (periodicidade, periodoDias) VALUES (:periodicidade, :periodoDias)`, col, t));
		}
		return { antes: gravada ? basico(gravada) : null, depois: basico(await bruta(codigo, t)) };
	});
}

async function excluir(lista) {
	const ids = c.codigos(lista);
	if (!ids.length) throw c.erro(422, 'Escolha ao menos uma periodicidade.');
	return c.b.emTransacao(null, async (t) => {
		const alvos = [];
		const problemas = [];
		for (const id of ids) {
			const l = await bruta(id, t, { travar: true });
			if (!l) throw c.erro(404, `Periodicidade ${id} não encontrada.`);
			const u = await c.usos(VINCULOS, id, t);
			if (u.length) problemas.push(`${l.id} - ${l.periodicidade}: usada em ${u.map((x) => `${x.qtd} ${x.rotulo}`).join(', ')}.`);
			alvos.push(basico(l));
		}
		if (problemas.length) {
			throw c.erro(409, problemas.length === 1 ? `Não é possível excluir a periodicidade ${problemas[0]}` : 'Nenhuma periodicidade foi excluída: algumas estão em uso.', problemas);
		}
		for (const a of alvos) await c.b.executar(`DELETE FROM ${c.PRI()}.editora_periodicidade WHERE id = :id`, { id: a.codigo }, t);
		return alvos;
	});
}

module.exports = {
	nome: 'periodicidade', campos, colunas, ATALHOS, LIMITES, opcoes: () => ({}),
	listar: (q, op) => c.listar(q, def, op), ler, gravar, excluir,
	ROTULOS: { nome: 'Periodicidade', periodo_dias: 'Período em dias' },
	paraLog: (r) => (r ? { nome: r.nome, periodo_dias: r.periodo_dias } : null),
	descricao: (r) => `${r.codigo} - ${r.nome}`,
};
