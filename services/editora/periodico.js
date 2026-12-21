const c = require('./comum');

/*
 * Editora > Cadastro > Periódico (SAX desktop: EDITORA/View/untPeriodico.pas, Model/claPeriodico.pas e
 * Model/claTabPrecos.pas, permissão 403). Tabela principal.editora_periodico + os planos de assinatura em
 * principal.editora_precosperiodico (tabela de preço + periodicidade + mídia + quantidade de edições, com valor,
 * promoção e validade).
 *
 * Regras do desktop mantidas: tipo e periodicidade obrigatórios; com "Permitir assinaturas" é obrigatório ao menos um
 * plano; cada plano exige tabela de preço, periodicidade e quantidade de edições; periódico definido como serviço não
 * gera edições.
 *
 * Diferenças de propósito:
 *   - nome do periódico obrigatório (o desktop deixava gravar sem nome e a lista ficava com linhas em branco);
 *   - dia de publicação de 1 a 31 e data final não anterior à inicial;
 *   - "Definir como serviço" exige o serviço (o desktop gravava o serviço 0);
 *   - os códigos escolhidos (tipo, periodicidade, editor, serviço, tabela de preço, mídia) são conferidos (422);
 *   - plano repetido (mesma tabela, periodicidade, mídia e quantidade) é avisado antes de gravar;
 *   - sem "Permitir assinaturas" os planos gravados ficam como estão (o desktop só escondia a aba);
 *   - a exclusão confere o uso (edições, planos vinculados, orçamentos/contratos) e responde 409; sem uso, os planos e
 *     as mídias vinculadas saem junto (no desktop a chave estrangeira recusava a exclusão).
 */

const LIMITES = { nome: 255, valor: 99999999.99, edicoes: 9999 };
const DATA = (col) => `IF(${col} > '1900-01-01', DATE_FORMAT(${col}, '%Y-%m-%d'), NULL)`;
const NOME_VENDEDOR = (a) => `COALESCE(NULLIF(TRIM(${a}.NOME), ''), TRIM(${a}.APELIDO))`;
const QTD_EDICOES = () => `(SELECT COUNT(*) FROM ${c.PRI()}.editora_edicao x WHERE x.id_periodico = p.id)`;
const QTD_PLANOS = () => `(SELECT COUNT(*) FROM ${c.PRI()}.editora_precosperiodico x WHERE x.Id_Periodico = p.id)`;
const ULTIMA_EDICAO = () => `(SELECT DATE_FORMAT(MAX(x.dataLancamento), '%Y-%m-%d') FROM ${c.PRI()}.editora_edicao x WHERE x.id_periodico = p.id AND x.dataLancamento > '1900-01-01')`;

// O que impede excluir o periódico (os planos e as mídias vinculadas saem junto)
const VINCULOS = [
	{ banco: 'principal', tabela: 'editora_edicao', coluna: 'id_periodico', rotulo: 'edição(ões)' },
	{ banco: 'principal', tabela: 'editora_planoperiodico', coluna: 'Id_Periodico', rotulo: 'regra(s) de plano de assinatura' },
	{ banco: 'principal', tabela: 'pro_orca', coluna: 'PERIODICO_ID', rotulo: 'item(ns) de orçamento/contrato' },
	{ banco: 'principal', tabela: 'ser_orca', coluna: 'PERIODICO_ID', rotulo: 'serviço(s) de orçamento/contrato' },
];

function campos() {
	return {
		codigo: { rotulo: 'Código', grupo: 'Periódico', tipo: 'numero', sql: 'p.id' },
		nome: { rotulo: 'Periódico', grupo: 'Periódico', tipo: 'texto', sql: "IFNULL(p.nomePeriodico, '')" },
		tipo: { rotulo: 'Tipo de periódico', grupo: 'Periódico', tipo: 'lista', sql: 'p.id_tipoPeriodico' },
		periodicidade: { rotulo: 'Periodicidade', grupo: 'Periódico', tipo: 'lista', sql: 'p.id_periodicidade' },
		editor: { rotulo: 'Editor responsável', grupo: 'Periódico', tipo: 'lista', sql: 'IFNULL(p.id_EditorResponsavel, 0)', semValor: 'IFNULL(p.id_EditorResponsavel, 0) = 0' },
		ativo: { rotulo: 'Ativo', grupo: 'Periódico', tipo: 'sn', sql: "IF(p.status = 1, 'S', 'N')" },
		dia_publicacao: { rotulo: 'Dia de publicação', grupo: 'Publicação', tipo: 'numero', sql: 'CAST(NULLIF(TRIM(p.diaPublicacao), \'\') AS UNSIGNED)' },
		data_inicio: { rotulo: 'Data de início', grupo: 'Publicação', tipo: 'data', sql: DATA('p.dataInicio') },
		data_fim: { rotulo: 'Data final', grupo: 'Publicação', tipo: 'data', sql: DATA('p.dataFim') },
		valor_exemplar: { rotulo: 'Valor do exemplar', grupo: 'Valores', tipo: 'numero', sql: 'IFNULL(p.valorExemplar, 0)' },
		permitir_assinaturas: { rotulo: 'Permite assinaturas', grupo: 'Assinaturas', tipo: 'sn', sql: "IFNULL(p.PERMITIR_ASSINATURAS, 'N')" },
		qtd_planos: { rotulo: 'Quantidade de planos de assinatura', grupo: 'Assinaturas', tipo: 'numero', sql: QTD_PLANOS() },
		servico: { rotulo: 'Definido como serviço', grupo: 'Serviço', tipo: 'sn', sql: "IFNULL(p.DEFINIR_COMO_SERVICO, 'N')" },
		valor_servico: { rotulo: 'Valor do serviço', grupo: 'Serviço', tipo: 'numero', sql: 'IFNULL(p.VALOR_SERVICO, 0)' },
		qtd_edicoes: { rotulo: 'Quantidade de edições', grupo: 'Edições', tipo: 'numero', sql: QTD_EDICOES() },
		ultima_edicao: { rotulo: 'Lançamento da última edição', grupo: 'Edições', tipo: 'data', sql: ULTIMA_EDICAO() },
	};
}

/* Colunas da grid: as padrão reproduzem a grid do desktop (código, tipo, periodicidade, periódico, editor, dia, datas, situação, valor). */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Periódico', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		nome: { rotulo: 'Periódico', grupo: 'Periódico', tipo: 'periodico', padrao: true, fixa: true, dado: 'nome', ordem: 'nome' },
		tipo: { rotulo: 'Tipo', grupo: 'Periódico', tipo: 'texto', padrao: true, dado: 'tipo_nome', ordem: 'tipo' },
		periodicidade: { rotulo: 'Periodicidade', grupo: 'Periódico', tipo: 'texto', padrao: true, dado: 'periodicidade_nome', ordem: 'periodicidade' },
		editor: { rotulo: 'Editor', grupo: 'Periódico', tipo: 'texto', padrao: true, dado: 'editor_nome', ordem: 'editor' },
		dia_publicacao: { rotulo: 'Dia publ.', grupo: 'Publicação', tipo: 'numero', padrao: true, dado: 'dia_publicacao', ordem: 'dia_publicacao' },
		data_inicio: { rotulo: 'Início', grupo: 'Publicação', tipo: 'data', padrao: true, dado: 'data_inicio', ordem: 'data_inicio' },
		data_fim: { rotulo: 'Fim', grupo: 'Publicação', tipo: 'data', padrao: true, dado: 'data_fim', ordem: 'data_fim' },
		valor_exemplar: { rotulo: 'Valor do exemplar', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'valor_exemplar', ordem: 'valor_exemplar' },
		situacao: { rotulo: 'Situação', grupo: 'Periódico', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'situacao' },
		permitir_assinaturas: { rotulo: 'Assinaturas', grupo: 'Assinaturas', tipo: 'sn', dado: 'permitir_assinaturas' },
		qtd_planos: { rotulo: 'Planos', grupo: 'Assinaturas', tipo: 'numero', sql: QTD_PLANOS() },
		servico: { rotulo: 'Como serviço', grupo: 'Serviço', tipo: 'sn', dado: 'definir_como_servico' },
		valor_servico: { rotulo: 'Valor do serviço', grupo: 'Serviço', tipo: 'moeda', sql: 'IFNULL(p.VALOR_SERVICO, 0)' },
		qtd_edicoes: { rotulo: 'Edições', grupo: 'Edições', tipo: 'numero', sql: QTD_EDICOES() },
		ultima_edicao: { rotulo: 'Última edição', grupo: 'Edições', tipo: 'data', sql: ULTIMA_EDICAO() },
	};
}

const ORDENACOES = {
	codigo: 'p.id', nome: 'p.nomePeriodico', tipo: 'tp.periodico', periodicidade: 'pe.periodicidade', editor: 'editor_nome',
	dia_publicacao: 'dia_publicacao', data_inicio: 'p.dataInicio', data_fim: 'p.dataFim', valor_exemplar: 'p.valorExemplar', situacao: 'p.status',
};

const ATALHOS = [
	{ nome: 'Ativos', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'sim' }] } },
	{ nome: 'Inativos', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'nao' }] } },
	{ nome: 'Com assinaturas e sem plano', definicao: { op: 'E', itens: [{ campo: 'permitir_assinaturas', operador: 'sim' }, { campo: 'qtd_planos', operador: 'igual', valor: 0 }] } },
	{ nome: 'Sem editor responsável', definicao: { op: 'E', itens: [{ campo: 'editor', operador: 'vazio' }] } },
	{ nome: 'Encerrados (data final passada)', definicao: { op: 'E', itens: [{ campo: 'data_fim', operador: 'mais_de_dias', valor: 0 }] } },
];

const basico = (l) => ({
	codigo: Number(l.id), nome: l.nomePeriodico || '',
	tipo_id: Number(l.id_tipoPeriodico) || 0, tipo_nome: l.tipo_nome || '',
	periodicidade_id: Number(l.id_periodicidade) || 0, periodicidade_nome: l.periodicidade_nome || '', periodo_dias: Number(l.periodoDias) || 0,
	editor_id: Number(l.id_EditorResponsavel) || 0, editor_nome: l.editor_nome || '',
	dia_publicacao: Number(l.dia_publicacao) || null, data_inicio: l.data_inicio || '', data_fim: l.data_fim || '',
	ativo: Number(l.status) === 1 ? 'S' : 'N', valor_exemplar: Number(l.valorExemplar) || 0,
	permitir_assinaturas: l.PERMITIR_ASSINATURAS === 'S' ? 'S' : 'N',
	definir_como_servico: l.DEFINIR_COMO_SERVICO === 'S' ? 'S' : 'N',
	servico_id: Number(l.SERVICO_ID) || 0, servico_nome: l.servico_nome || '', valor_servico: Number(l.VALOR_SERVICO) || 0,
});

const def = {
	alias: 'p', busca: ['p.nomePeriodico', 'tp.periodico', 'pe.periodicidade'], campos, colunas, ORDENACOES, basico,
	ordemPadrao: 'p.status DESC, p.nomePeriodico, p.id',
	// situacao: S (ativos), N (inativos) ou vazio (todos)
	filtros: (q, where) => {
		if (q.situacao === 'S') where.push('p.status = 1');
		else if (q.situacao === 'N') where.push('IFNULL(p.status, 0) <> 1');
	},
	from: () => `${c.PRI()}.editora_periodico p
		LEFT JOIN ${c.PRI()}.editora_tipoperiodico tp ON tp.id = p.id_tipoPeriodico
		LEFT JOIN ${c.PRI()}.editora_periodicidade pe ON pe.id = p.id_periodicidade
		LEFT JOIN ${c.PUB()}.cad_vend v ON v.CODIGO = p.id_EditorResponsavel
		LEFT JOIN ${c.PUB()}.cad_serv s ON s.CODIGO = p.SERVICO_ID AND p.SERVICO_ID > 0`,
	select: () => `p.id, p.nomePeriodico, p.id_tipoPeriodico, tp.periodico AS tipo_nome, p.id_periodicidade, pe.periodicidade AS periodicidade_nome,
		pe.periodoDias, p.id_EditorResponsavel, ${NOME_VENDEDOR('v')} AS editor_nome, CAST(NULLIF(TRIM(p.diaPublicacao), '') AS UNSIGNED) AS dia_publicacao,
		${DATA('p.dataInicio')} AS data_inicio, ${DATA('p.dataFim')} AS data_fim, p.status, p.valorExemplar, p.PERMITIR_ASSINATURAS,
		p.DEFINIR_COMO_SERVICO, p.SERVICO_ID, TRIM(s.APLICACAO) AS servico_nome, p.VALOR_SERVICO`,
};

/** Opções das listas do filtro avançado (tipos, periodicidades e editores usados). */
async function opcoes() {
	const [tipos, periodicidades, editores] = await Promise.all([
		c.b.consultar(`SELECT id AS valor, periodico AS texto FROM ${c.PRI()}.editora_tipoperiodico ORDER BY periodico`),
		c.b.consultar(`SELECT id AS valor, periodicidade AS texto FROM ${c.PRI()}.editora_periodicidade ORDER BY periodoDias, periodicidade`),
		c.b.consultar(`SELECT DISTINCT v.CODIGO AS valor, ${NOME_VENDEDOR('v')} AS texto FROM ${c.PRI()}.editora_periodico p
			JOIN ${c.PUB()}.cad_vend v ON v.CODIGO = p.id_EditorResponsavel ORDER BY 2`),
	]);
	return { tipo: tipos, periodicidade: periodicidades, editor: editores };
}

async function bruta(id, t = null, { travar = false } = {}) {
	const [l] = await c.b.consultar(`SELECT ${def.select()} FROM ${def.from()} WHERE p.id = :id ${travar ? 'FOR UPDATE' : ''}`, { id: Number(id) || 0 }, t);
	return l || null;
}

const plano = (l) => ({
	id: Number(l.ID), tabela_id: Number(l.Id_Tabpreco), tabela_nome: l.tabela_nome || '',
	periodicidade_id: Number(l.Id_Periodicidade) || 0, periodicidade_nome: l.periodicidade_nome || '',
	midia_id: Number(l.Id_Midia) || 0, midia_nome: l.midia_nome || '', quantidade_edicoes: Number(l.QUANTIDADE_EDICOES) || 0,
	valor: Number(l.Valor) || 0, valor_promocao: Number(l.ValorPromocao) || 0, validade: l.validade || '',
});

async function planos(id, t = null) {
	const linhas = await c.b.consultar(`SELECT pp.ID, pp.Id_Tabpreco, TRIM(tb.DESCRICAO) AS tabela_nome, pp.Id_Periodicidade, pe.periodicidade AS periodicidade_nome,
		pp.Id_Midia, m.Descricao AS midia_nome, pp.QUANTIDADE_EDICOES, pp.Valor, pp.ValorPromocao, ${DATA('pp.Validade')} AS validade
		FROM ${c.PRI()}.editora_precosperiodico pp
		LEFT JOIN ${c.PUB()}.tab_precos tb ON tb.CODIGO = pp.Id_Tabpreco
		LEFT JOIN ${c.PRI()}.editora_periodicidade pe ON pe.id = pp.Id_Periodicidade
		LEFT JOIN ${c.PRI()}.editora_midias m ON m.id = pp.Id_Midia
		WHERE pp.Id_Periodico = :id ORDER BY pe.periodoDias, tb.DESCRICAO, pp.QUANTIDADE_EDICOES, pp.ID`, { id: Number(id) || 0 }, t);
	return linhas.map(plano);
}

/** Periódico completo: dados, planos, uso e as últimas edições (para a tela e a prévia). */
async function ler(id) {
	const l = await bruta(id);
	if (!l) return null;
	const [lista, uso, edicoes] = await Promise.all([
		planos(l.id), c.usos(VINCULOS, l.id),
		c.b.consultar(`SELECT e.id, e.nomeEdicao AS nome, e.volume, ${DATA('e.dataLancamento')} AS lancamento FROM ${c.PRI()}.editora_edicao e
			WHERE e.id_periodico = :id ORDER BY e.dataLancamento DESC, e.id DESC LIMIT 5`, { id: l.id }).catch(() => []),
	]);
	return {
		...basico(l), planos: lista, uso,
		edicoes: edicoes.map((e) => ({ codigo: Number(e.id), nome: e.nome || '', volume: e.volume, lancamento: e.lancamento || '' })),
	};
}

async function existe(t, sql, id) {
	if (!id) return false;
	const [r] = await c.b.consultar(sql, { id }, t);
	return !!r;
}

/** Corpo da tela conferido. Lança 422 com todos os problemas (os códigos são conferidos em conferirCodigos). */
function normalizar(d = {}) {
	const problemas = [];
	const nome = c.texto(d.nome);
	if (!nome) problemas.push('Informe o nome do periódico.');
	else if (nome.length > LIMITES.nome) problemas.push(`O nome vai até ${LIMITES.nome} caracteres.`);
	const tipo = c.inteiro(d.tipo_id) || 0;
	if (!(tipo > 0)) problemas.push('Escolha o tipo de periódico.');
	const periodicidade = c.inteiro(d.periodicidade_id) || 0;
	if (!(periodicidade > 0)) problemas.push('Escolha a periodicidade.');
	const editor = c.inteiro(d.editor_id) || 0;
	const dia = c.inteiro(d.dia_publicacao);
	if (dia !== null && (Number.isNaN(dia) || dia < 1 || dia > 31)) problemas.push('O dia de publicação vai de 1 a 31.');
	const inicio = d.data_inicio ? c.data(d.data_inicio) : '';
	const fim = d.data_fim ? c.data(d.data_fim) : '';
	if (d.data_inicio && !inicio) problemas.push('A data de início não é válida.');
	if (d.data_fim && !fim) problemas.push('A data final não é válida.');
	if (inicio && fim && fim < inicio) problemas.push('A data final não pode ser anterior à data de início.');
	const valor = c.numero(d.valor_exemplar);
	if (valor !== null && (Number.isNaN(valor) || valor < 0 || valor > LIMITES.valor)) problemas.push('O valor do exemplar não é válido.');
	const assinaturas = d.permitir_assinaturas === 'S' ? 'S' : 'N';
	const comoServico = d.definir_como_servico === 'S' ? 'S' : 'N';
	const servico = c.inteiro(d.servico_id) || 0;
	const valorServico = c.numero(d.valor_servico);
	if (comoServico === 'S' && !(servico > 0)) problemas.push('Escolha o serviço do periódico definido como serviço.');
	if (valorServico !== null && (Number.isNaN(valorServico) || valorServico < 0 || valorServico > LIMITES.valor)) problemas.push('O valor do serviço não é válido.');

	const listaPlanos = [];
	if (assinaturas === 'S') {
		const recebidos = Array.isArray(d.planos) ? d.planos : [];
		if (!recebidos.length) problemas.push('Com "Permitir assinaturas" marcado, informe ao menos um plano de assinatura.');
		const chaves = new Set();
		recebidos.forEach((p, i) => {
			const n = i + 1;
			const pl = {
				id: c.inteiro(p.id) || 0, tabela: c.inteiro(p.tabela_id) || 0, periodicidade: c.inteiro(p.periodicidade_id) || 0,
				midia: c.inteiro(p.midia_id) || 0, edicoes: c.inteiro(p.quantidade_edicoes), valor: c.numero(p.valor),
				promocao: c.numero(p.valor_promocao), validade: p.validade ? c.data(p.validade) : '',
			};
			if (!(pl.tabela > 0)) problemas.push(`Plano ${n}: escolha a tabela de preço.`);
			if (!(pl.periodicidade > 0)) problemas.push(`Plano ${n}: escolha a periodicidade.`);
			if (!(pl.edicoes > 0) || pl.edicoes > LIMITES.edicoes) problemas.push(`Plano ${n}: informe a quantidade de edições (1 a ${LIMITES.edicoes}).`);
			for (const [campo, rotulo] of [['valor', 'valor'], ['promocao', 'valor promocional']]) {
				if (pl[campo] === null) pl[campo] = 0;
				if (Number.isNaN(pl[campo]) || pl[campo] < 0 || pl[campo] > LIMITES.valor) problemas.push(`Plano ${n}: o ${rotulo} não é válido.`);
			}
			if (p.validade && !pl.validade) problemas.push(`Plano ${n}: a validade não é válida.`);
			const chave = [pl.tabela, pl.periodicidade, pl.midia, pl.edicoes].join('|');
			if (chaves.has(chave)) problemas.push(`Plano ${n}: repete a tabela, a periodicidade, a mídia e a quantidade de edições de outro plano.`);
			chaves.add(chave);
			listaPlanos.push(pl);
		});
	}
	if (problemas.length) throw c.erro(422, problemas.join(' '), problemas);
	return {
		colunas: {
			id_tipoPeriodico: tipo, id_periodicidade: periodicidade, id_EditorResponsavel: editor || null, nomePeriodico: nome,
			diaPublicacao: dia === null ? null : String(dia), dataInicio: inicio || null, dataFim: fim || null, status: d.ativo === 'N' ? 0 : 1,
			valorExemplar: valor === null ? 0 : valor, PERMITIR_ASSINATURAS: assinaturas, DEFINIR_COMO_SERVICO: comoServico,
			SERVICO_ID: comoServico === 'S' ? servico : (servico || null), VALOR_SERVICO: valorServico === null ? 0 : valorServico,
		},
		planos: assinaturas === 'S' ? listaPlanos : null,
	};
}

/** Confere que os códigos escolhidos existem (422 com a lista). */
async function conferirCodigos(t, { colunas: col, planos: lista }) {
	const problemas = [];
	const PRI = c.PRI();
	const PUB = c.PUB();
	if (!await existe(t, `SELECT 1 FROM ${PRI}.editora_tipoperiodico WHERE id = :id`, col.id_tipoPeriodico)) problemas.push(`O tipo de periódico ${col.id_tipoPeriodico} não existe.`);
	if (!await existe(t, `SELECT 1 FROM ${PRI}.editora_periodicidade WHERE id = :id`, col.id_periodicidade)) problemas.push(`A periodicidade ${col.id_periodicidade} não existe.`);
	if (col.id_EditorResponsavel && !await existe(t, `SELECT 1 FROM ${PUB}.cad_vend WHERE CODIGO = :id`, col.id_EditorResponsavel)) problemas.push(`O editor responsável ${col.id_EditorResponsavel} não existe.`);
	if (col.SERVICO_ID && !await existe(t, `SELECT 1 FROM ${PUB}.cad_serv WHERE CODIGO = :id`, col.SERVICO_ID)) problemas.push(`O serviço ${col.SERVICO_ID} não existe.`);
	for (const [i, pl] of (lista || []).entries()) {
		if (!await existe(t, `SELECT 1 FROM ${PUB}.tab_precos WHERE CODIGO = :id`, pl.tabela)) problemas.push(`Plano ${i + 1}: a tabela de preço ${pl.tabela} não existe.`);
		if (!await existe(t, `SELECT 1 FROM ${PRI}.editora_periodicidade WHERE id = :id`, pl.periodicidade)) problemas.push(`Plano ${i + 1}: a periodicidade ${pl.periodicidade} não existe.`);
		if (pl.midia && !await existe(t, `SELECT 1 FROM ${PRI}.editora_midias WHERE id = :id`, pl.midia)) problemas.push(`Plano ${i + 1}: a mídia ${pl.midia} não existe.`);
	}
	if (problemas.length) throw c.erro(422, problemas.join(' '), problemas);
}

/** Grava os planos do periódico: altera os que vieram com id, inclui os novos e exclui os que saíram da lista. */
async function gravarPlanos(t, id, lista) {
	const PRI = c.PRI();
	const atuais = await planos(id, t);
	const mantidos = new Set(lista.filter((p) => p.id).map((p) => p.id));
	const removidos = atuais.filter((p) => !mantidos.has(p.id));
	// Plano já ligado a um plano de assinatura (editora_planoperiodico) não sai: o desktop recusaria pela chave estrangeira
	if (removidos.length && await c.temColuna('principal', 'editora_planoperiodico', 'Id_TabPreco')) {
		const presos = [];
		for (const r of removidos) {
			const [u] = await c.b.consultar(`SELECT COUNT(*) AS n FROM ${PRI}.editora_planoperiodico WHERE Id_Periodico = :p AND Id_TabPreco = :tb`, { p: id, tb: r.tabela_id }, t);
			const [outros] = await c.b.consultar(`SELECT COUNT(*) AS n FROM ${PRI}.editora_precosperiodico WHERE Id_Periodico = :p AND Id_Tabpreco = :tb AND ID <> :id`, { p: id, tb: r.tabela_id, id: r.id }, t);
			if (Number(u.n) && !Number(outros.n)) presos.push(`${r.tabela_nome || `tabela ${r.tabela_id}`} (${r.quantidade_edicoes} edições)`);
		}
		if (presos.length) throw c.erro(409, `Não é possível remover o(s) plano(s) ${presos.join(', ')}: estão ligados a planos de assinatura.`, presos);
	}
	for (const r of removidos) await c.b.executar(`DELETE FROM ${PRI}.editora_precosperiodico WHERE ID = :id AND Id_Periodico = :p`, { id: r.id, p: id }, t);
	const idsAtuais = new Set(atuais.map((p) => p.id));
	for (const pl of lista) {
		const valores = {
			p: id, tb: pl.tabela, pe: pl.periodicidade, m: pl.midia || null, q: pl.edicoes, v: pl.valor, vp: pl.promocao, val: pl.validade || null, id: pl.id,
		};
		if (pl.id && idsAtuais.has(pl.id)) {
			await c.b.executar(`UPDATE ${PRI}.editora_precosperiodico SET Id_Tabpreco = :tb, Id_Periodicidade = :pe, Id_Midia = :m, QUANTIDADE_EDICOES = :q,
				Valor = :v, ValorPromocao = :vp, Validade = :val WHERE ID = :id AND Id_Periodico = :p`, valores, t);
		} else {
			await c.b.inserir(`INSERT INTO ${PRI}.editora_precosperiodico (Id_Tabpreco, Id_Periodico, Valor, ValorPromocao, Validade, Id_Midia, Id_Periodicidade, QUANTIDADE_EDICOES)
				VALUES (:tb, :p, :v, :vp, :val, :m, :pe, :q)`, valores, t);
		}
	}
}

const resumoPlanos = (lista) => lista.map((p) => `${p.tabela_nome || p.tabela_id} / ${p.periodicidade_nome} / ${p.midia_nome || 'sem mídia'} / ${p.quantidade_edicoes} ed. / R$ ${c.moedaLog(p.valor)}${p.valor_promocao ? ` (promoção R$ ${c.moedaLog(p.valor_promocao)}${p.validade ? ` até ${c.dataLog(p.validade)}` : ''})` : ''}`).join('; ');

async function gravar(id, dados) {
	const corpo = normalizar(dados);
	return c.b.emTransacao(null, async (t) => {
		const gravado = id ? await bruta(id, t, { travar: true }) : null;
		if (id && !gravado) throw c.erro(404, `Periódico ${id} não encontrado.`);
		await conferirCodigos(t, corpo);
		const antes = gravado ? { ...basico(gravado), planos: resumoPlanos(await planos(id, t)) } : null;
		const col = corpo.colunas;
		let codigo = Number(id) || 0;
		const nomes = Object.keys(col);
		if (gravado) {
			await c.b.executar(`UPDATE ${c.PRI()}.editora_periodico SET ${nomes.map((n) => `${n} = :${n}`).join(', ')} WHERE id = :codigo`, { ...col, codigo }, t);
		} else {
			codigo = Number(await c.b.inserir(`INSERT INTO ${c.PRI()}.editora_periodico (${nomes.join(', ')}) VALUES (${nomes.map((n) => `:${n}`).join(', ')})`, col, t));
		}
		if (corpo.planos) await gravarPlanos(t, codigo, corpo.planos);
		return { antes, depois: { ...basico(await bruta(codigo, t)), planos: resumoPlanos(await planos(codigo, t)) } };
	});
}

async function excluir(lista) {
	const ids = c.codigos(lista);
	if (!ids.length) throw c.erro(422, 'Escolha ao menos um periódico.');
	return c.b.emTransacao(null, async (t) => {
		const alvos = [];
		const problemas = [];
		for (const id of ids) {
			const l = await bruta(id, t, { travar: true });
			if (!l) throw c.erro(404, `Periódico ${id} não encontrado.`);
			const u = await c.usos(VINCULOS, id, t);
			if (u.length) problemas.push(`${l.id} - ${l.nomePeriodico || 'sem nome'}: usado em ${u.map((x) => `${x.qtd} ${x.rotulo}`).join(', ')}.`);
			alvos.push({ ...basico(l), planos: resumoPlanos(await planos(id, t)) });
		}
		if (problemas.length) {
			throw c.erro(409, problemas.length === 1
				? `Não é possível excluir o periódico ${problemas[0]} Para deixar de usá-lo, inative o periódico.`
				: 'Nenhum periódico foi excluído: alguns estão em uso. Desmarque-os e exclua os demais, ou inative-os.', problemas);
		}
		for (const a of alvos) {
			await c.b.executar(`DELETE FROM ${c.PRI()}.editora_precosperiodico WHERE Id_Periodico = :id`, { id: a.codigo }, t);
			if (await c.temColuna('principal', 'editora_midiasperiodico', 'id_Periodico')) {
				await c.b.executar(`DELETE FROM ${c.PRI()}.editora_midiasperiodico WHERE id_Periodico = :id`, { id: a.codigo }, t);
			}
			await c.b.executar(`DELETE FROM ${c.PRI()}.editora_periodico WHERE id = :id`, { id: a.codigo }, t);
		}
		return alvos;
	});
}

/** Mídias da Editora (editora_midias) para o modal de busca do plano de assinatura: { total, data }. */
async function midias(q) {
	const termo = c.texto(q.texto);
	const repl = { t: `%${termo.replace(/[\\%_]/g, (x) => '\\' + x)}%`, n: /^\d+$/.test(termo) ? Number(termo) : -1 };
	const where = termo ? 'WHERE (m.Descricao LIKE :t OR m.id = :n)' : '';
	const [contagem] = await c.b.consultar(`SELECT COUNT(*) AS total FROM ${c.PRI()}.editora_midias m ${where}`, repl);
	const limite = Math.min(Math.max(parseInt(q.limit, 10) || 30, 1), 100);
	const linhas = await c.b.consultar(`SELECT m.id, m.Descricao FROM ${c.PRI()}.editora_midias m ${where}
		ORDER BY m.Descricao LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, repl);
	return { total: Number(contagem.total), data: linhas.map((l) => ({ codigo: Number(l.id), descricao: l.Descricao || '' })) };
}

module.exports = {
	nome: 'periódico', campos, colunas, ATALHOS, LIMITES, opcoes,
	listar: (q, op) => c.listar(q, def, op), ler, gravar, excluir, midias,
	ROTULOS: {
		nome: 'Periódico', tipo_nome: 'Tipo de periódico', periodicidade_nome: 'Periodicidade', editor_nome: 'Editor responsável',
		dia_publicacao: 'Dia de publicação', data_inicio: 'Data de início', data_fim: 'Data final', ativo: 'Ativo', valor_exemplar: 'Valor do exemplar',
		permitir_assinaturas: 'Permitir assinaturas', definir_como_servico: 'Definir como serviço', servico_nome: 'Serviço', valor_servico: 'Valor do serviço',
		planos: 'Planos de assinatura',
	},
	paraLog: (r) => (r ? {
		nome: r.nome, tipo_nome: r.tipo_nome, periodicidade_nome: r.periodicidade_nome, editor_nome: r.editor_nome, dia_publicacao: r.dia_publicacao,
		data_inicio: c.dataLog(r.data_inicio), data_fim: c.dataLog(r.data_fim), ativo: r.ativo, valor_exemplar: c.moedaLog(r.valor_exemplar), permitir_assinaturas: r.permitir_assinaturas,
		definir_como_servico: r.definir_como_servico, servico_nome: r.servico_id ? `${r.servico_id} - ${r.servico_nome}` : '', valor_servico: c.moedaLog(r.valor_servico),
		planos: r.planos,
	} : null),
	descricao: (r) => `${r.codigo} - ${r.nome}`,
};
