const c = require('./comum');

/*
 * Editora > Cadastro > Mídias (SAX desktop: EDITORA/View/untMidias.pas e Model/claMidias.pas, permissão 404).
 * Tabela principal.editora_midias: id e Descricao (única, 255). Usada por:
 *   - editora_precosperiodico.Id_Midia (mídia do plano de assinatura do periódico, sem chave estrangeira);
 *   - editora_midiasperiodico.id_Midias e editora_midiasedicao.id_Midias (vínculos do desktop, com chave estrangeira).
 *
 * Diferenças de propósito em relação ao desktop:
 *   - a descrição repetida é avisada antes de gravar, sem diferenciar maiúsculas de minúsculas (o desktop dependia do
 *     índice único e mostrava o erro do MySQL);
 *   - a exclusão confere o uso: mídia em plano, periódico ou edição não é excluída (409), em vez do erro da chave
 *     estrangeira (ou da exclusão silenciosa quando só os planos a usavam).
 */

const LIMITES = { nome: 255 };
const QTD_PLANOS = () => `(SELECT COUNT(*) FROM ${c.PRI()}.editora_precosperiodico pp WHERE pp.Id_Midia = m.id)`;
const QTD_PERIODICOS = () => `(SELECT COUNT(DISTINCT x.periodico) FROM (
		SELECT pp.Id_Midia AS midia, pp.Id_Periodico AS periodico FROM ${c.PRI()}.editora_precosperiodico pp
		UNION SELECT mp.id_Midias, mp.id_Periodico FROM ${c.PRI()}.editora_midiasperiodico mp) x WHERE x.midia = m.id)`;
const QTD_EDICOES = () => `(SELECT COUNT(*) FROM ${c.PRI()}.editora_midiasedicao me WHERE me.id_Midias = m.id)`;

function campos() {
	return {
		codigo: { rotulo: 'Código', grupo: 'Mídia', tipo: 'numero', sql: 'm.id' },
		nome: { rotulo: 'Mídia', grupo: 'Mídia', tipo: 'texto', sql: 'm.Descricao' },
		qtd_planos: { rotulo: 'Quantidade de planos de assinatura', grupo: 'Uso', tipo: 'numero', sql: QTD_PLANOS() },
		qtd_periodicos: { rotulo: 'Quantidade de periódicos', grupo: 'Uso', tipo: 'numero', sql: QTD_PERIODICOS() },
		qtd_edicoes: { rotulo: 'Quantidade de edições', grupo: 'Uso', tipo: 'numero', sql: QTD_EDICOES() },
	};
}

/* Colunas da grid: as padrão reproduzem a grid do desktop (código e descrição) mais o uso. */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Mídia', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		nome: { rotulo: 'Mídia', grupo: 'Mídia', tipo: 'midia', padrao: true, fixa: true, dado: 'nome', ordem: 'nome' },
		qtd_periodicos: { rotulo: 'Periódicos', grupo: 'Uso', tipo: 'numero', padrao: true, dado: 'qtd_periodicos', ordem: 'qtd_periodicos' },
		qtd_planos: { rotulo: 'Planos de assinatura', grupo: 'Uso', tipo: 'numero', padrao: true, dado: 'qtd_planos', ordem: 'qtd_planos' },
		qtd_edicoes: { rotulo: 'Edições', grupo: 'Uso', tipo: 'numero', sql: QTD_EDICOES() },
	};
}

const ORDENACOES = { codigo: 'm.id', nome: 'm.Descricao', qtd_planos: 'qtd_planos', qtd_periodicos: 'qtd_periodicos' };

const ATALHOS = [
	{ nome: 'Sem uso', definicao: { op: 'E', itens: [
		{ campo: 'qtd_planos', operador: 'igual', valor: 0 },
		{ campo: 'qtd_periodicos', operador: 'igual', valor: 0 },
		{ campo: 'qtd_edicoes', operador: 'igual', valor: 0 },
	] } },
	{ nome: 'Usadas em planos de assinatura', definicao: { op: 'E', itens: [{ campo: 'qtd_planos', operador: 'maior', valor: 0 }] } },
];

const basico = (l) => ({
	codigo: Number(l.id), nome: l.Descricao || '',
	qtd_planos: Number(l.qtd_planos) || 0, qtd_periodicos: Number(l.qtd_periodicos) || 0, qtd_edicoes: Number(l.qtd_edicoes) || 0,
});

const def = {
	alias: 'm', busca: ['m.Descricao'], campos, colunas, ORDENACOES, basico, ordemPadrao: 'm.Descricao, m.id',
	from: () => `${c.PRI()}.editora_midias m`,
	select: () => `m.id, m.Descricao, ${QTD_PLANOS()} AS qtd_planos, ${QTD_PERIODICOS()} AS qtd_periodicos, ${QTD_EDICOES()} AS qtd_edicoes`,
};

async function bruta(id, t = null, { travar = false } = {}) {
	const [l] = await c.b.consultar(`SELECT ${def.select()} FROM ${def.from()} WHERE m.id = :id ${travar ? 'FOR UPDATE' : ''}`, { id: Number(id) || 0 }, t);
	return l || null;
}

async function ler(id) {
	const l = await bruta(id);
	if (!l) return null;
	const periodicos = await c.b.consultar(`SELECT p.id, p.nomePeriodico AS nome, p.status,
			(SELECT COUNT(*) FROM ${c.PRI()}.editora_precosperiodico pp WHERE pp.Id_Periodico = p.id AND pp.Id_Midia = :id) AS planos
		FROM ${c.PRI()}.editora_periodico p
		WHERE p.id IN (SELECT pp.Id_Periodico FROM ${c.PRI()}.editora_precosperiodico pp WHERE pp.Id_Midia = :id
			UNION SELECT mp.id_Periodico FROM ${c.PRI()}.editora_midiasperiodico mp WHERE mp.id_Midias = :id)
		ORDER BY p.status DESC, p.nomePeriodico LIMIT 50`, { id: l.id });
	return {
		...basico(l),
		periodicos: periodicos.map((p) => ({ codigo: Number(p.id), nome: p.nome || `Periódico ${p.id}`, ativo: Number(p.status) === 1, planos: Number(p.planos) || 0 })),
	};
}

function normalizar(d = {}) {
	const problemas = [];
	const nome = c.texto(d.nome);
	if (!nome) problemas.push('Informe a mídia.');
	else if (nome.length > LIMITES.nome) problemas.push(`A mídia vai até ${LIMITES.nome} caracteres.`);
	if (problemas.length) throw c.erro(422, problemas.join(' '), problemas);
	return { Descricao: nome };
}

async function gravar(id, dados) {
	const col = normalizar(dados);
	return c.b.emTransacao(null, async (t) => {
		const gravado = id ? await bruta(id, t, { travar: true }) : null;
		if (id && !gravado) throw c.erro(404, `Mídia ${id} não encontrada.`);
		const outro = await c.repetido(t, 'editora_midias', 'Descricao', col.Descricao, id);
		if (outro) throw c.erro(409, `Já existe a mídia ${outro}.`, { repetido: outro });
		let codigo = Number(id) || 0;
		if (gravado) {
			await c.b.executar(`UPDATE ${c.PRI()}.editora_midias SET Descricao = :Descricao WHERE id = :codigo`, { ...col, codigo }, t);
		} else {
			codigo = Number(await c.b.inserir(`INSERT INTO ${c.PRI()}.editora_midias (Descricao) VALUES (:Descricao)`, col, t));
		}
		return { antes: gravado ? basico(gravado) : null, depois: basico(await bruta(codigo, t)) };
	});
}

function usoTexto(l) {
	const partes = [];
	if (Number(l.qtd_planos)) partes.push(`${l.qtd_planos} plano(s) de assinatura`);
	if (Number(l.qtd_periodicos)) partes.push(`${l.qtd_periodicos} periódico(s)`);
	if (Number(l.qtd_edicoes)) partes.push(`${l.qtd_edicoes} edição(ões)`);
	return partes.join(', ');
}

async function excluir(lista) {
	const ids = c.codigos(lista);
	if (!ids.length) throw c.erro(422, 'Escolha ao menos uma mídia.');
	return c.b.emTransacao(null, async (t) => {
		const alvos = [];
		const problemas = [];
		for (const id of ids) {
			const l = await bruta(id, t, { travar: true });
			if (!l) throw c.erro(404, `Mídia ${id} não encontrada.`);
			const uso = usoTexto(l);
			if (uso) problemas.push(`${l.id} - ${l.Descricao}: usada em ${uso}.`);
			alvos.push(basico(l));
		}
		if (problemas.length) {
			throw c.erro(409, problemas.length === 1 ? `Não é possível excluir a mídia ${problemas[0]}` : 'Nenhuma mídia foi excluída: algumas estão em uso.', problemas);
		}
		for (const a of alvos) await c.b.executar(`DELETE FROM ${c.PRI()}.editora_midias WHERE id = :id`, { id: a.codigo }, t);
		return alvos;
	});
}

module.exports = {
	nome: 'mídia', campos, colunas, ATALHOS, LIMITES, opcoes: () => ({}),
	listar: (q, op) => c.listar(q, def, op), ler, gravar, excluir,
	ROTULOS: { nome: 'Mídia' },
	paraLog: (r) => (r ? { nome: r.nome } : null),
	descricao: (r) => `${r.codigo} - ${r.nome}`,
};
