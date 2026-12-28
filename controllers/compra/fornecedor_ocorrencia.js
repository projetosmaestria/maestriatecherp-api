const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const auditoria = require('../../utils/auditoria');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('./fornecedor_ocorrencia_filtros');
const config = require('../../services/compras/avaliacao_fornecedor/config');
const situacaoCompra = require('../../services/compras/solicitacao_situacao');
const filiais = require('../../utils/filiais_usuario');
const orcRegras = require('./orcamento_compra_regras');

/*
 * Compras > Ocorrências de fornecedor (etapa 2 da avaliação de fornecedores; decisões em
 * saxweb-ia/decisoes/compras/avaliacao_fornecedores.md, contrato em docs/avaliacao_fornecedores.md).
 * Tabela principal.fornecedor_ocorrencia (scripts_banco/script_avaliacao_fornecedores.sql, seção 9).
 *   GET    /fornecedor_ocorrencia               listagem (1030.01): texto, tipo, situacao, gravidade, fornecedor,
 *                                               data_inicio, data_fim, avancado, colunas, ordem, offset, limit
 *                                               (-1 = exportação, exige 1030.05), somente_total=1
 *   GET    /fornecedor_ocorrencia/filtros       catálogo do filtro avançado
 *   GET    /fornecedor_ocorrencia/:id           registro (1030.01)
 *   GET    /fornecedor_ocorrencia/:id/resumo    prévia: registro, contato (002.01), classe (1029.01), pedido, nota e as
 *                                               outras ocorrências do fornecedor; imprimir=1 (PDF) exige 1030.05
 *   POST   /fornecedor_ocorrencia               inclui (1030.02)
 *   PUT    /fornecedor_ocorrencia/:id           altera (1030.03); encerrada só depois de reaberta
 *   DELETE /fornecedor_ocorrencia/:ids          exclui (1030.04), tudo ou nada; encerrada não se exclui (409)
 *   PUT    /fornecedor_ocorrencia/:id/encerrar  encerra o plano de ação com o resultado (1030.06)
 *   PUT    /fornecedor_ocorrencia/:id/reabrir   reabre (1030.06)
 * O registro vale com a avaliação desligada; ligada, toda mudança recalcula o fornecedor (antigo e novo) em segundo
 * plano: reclamação e não conformidade descontam pontos da qualidade, fraude e não conformidade gravíssima são
 * eliminatórias (classe D), elogio e auditoria não mudam a nota.
 */

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Compra &gt; 1030 - Ocorrências de fornecedor';
const PERMISSOES = {
	consultar: { codigo: '1030.01', nome: 'Consultar', acao: 'consultar as ocorrências de fornecedor' },
	novo: { codigo: '1030.02', nome: 'Novo', acao: 'registrar ocorrências de fornecedor' },
	alterar: { codigo: '1030.03', nome: 'Alterar', acao: 'alterar ocorrências de fornecedor' },
	excluir: { codigo: '1030.04', nome: 'Excluir', acao: 'excluir ocorrências de fornecedor' },
	relatorios: { codigo: '1030.05', nome: 'Relatórios', acao: 'exportar as ocorrências de fornecedor' },
	encerrar: { codigo: '1030.06', nome: 'Encerrar plano de ação', acao: 'encerrar ou reabrir o plano de ação das ocorrências' },
};
async function exigir(req, res, p) {
	if (await helper.verificarPermissao(p.codigo, req.userId)) return true;
	res.status(403).json({ message: `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${p.nome} (${p.codigo})</small>` });
	return false;
}

// Dados de outras telas mostrados na prévia (sem a permissão, o bloco volta bloqueado com o caminho)
const CAMINHO_ABA = CAMINHO.slice(0, CAMINHO.indexOf(' &gt; 1030'));
const OUTRAS = {
	fornecedor: { codigo: '002.01', acao: 'consultar o contato do fornecedor', caminho: `${CAMINHO_ABA.replace(/ &gt; Compra$/, '')} &gt; Cadastros &gt; Fornecedores &gt; 002 - Fornecedores &gt; Marcar Consultar (002.01)` },
	avaliacao: { codigo: '1029.01', acao: 'consultar a avaliação de fornecedores', caminho: `${CAMINHO_ABA} &gt; 1029 - Avaliação de fornecedores &gt; Marcar Consultar (1029.01)` },
};
const bloqueado = (p) => ({ bloqueado: true, mensagem: `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${p.caminho}</small>` });

const PRI = () => `${bancoEmpresa.prefixo()}_principal`;
const PUB = () => `${bancoEmpresa.prefixo()}_publico`;
const consultar = (sql, replacements = {}) => principal.query(sql, { type: QueryTypes.SELECT, replacements });
const executar = (sql, replacements = {}) => principal.query(sql, { replacements });

const TIPOS = Object.fromEntries(filtros.TIPOS.map((t) => [t.valor, t.texto]));
const GRAVIDADES = Object.fromEntries(filtros.GRAVIDADES.map((t) => [t.valor, t.texto]));
const SITUACOES = { A: 'Aberta', E: 'Encerrada' };
const ROTULOS = {
	fornecedor: 'Fornecedor', pedido: 'Pedido de compra', nota: 'Nota fiscal', tipo: 'Tipo', gravidade: 'Gravidade', data: 'Data',
	descricao: 'Descrição', plano_acao: 'Plano de ação', prazo_plano: 'Prazo do plano', resultado: 'Resultado', situacao: 'Situação',
};
const LOG = { tabela: 'fornecedor_ocorrencia', entidade: 'Ocorrência de fornecedor', rotulos: ROTULOS };

const hojeIso = () => {
	const d = new Date();
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const dataValida = (v) => {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v || ''))) return false;
	const d = new Date(`${v}T12:00:00Z`);
	return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};
const inteiro = (v) => {
	if (v === undefined || v === null || v === '') return 0;
	const n = Number(v);
	return Number.isInteger(n) && n >= 0 ? n : NaN;
};

/**
 * Validação pura do corpo (sem banco). Devolve { dados, problemas }. A existência do fornecedor, do pedido e da nota é
 * conferida depois em conferirVinculos.
 */
function validar(body = {}, hoje = hojeIso()) {
	const problemas = [];
	const dados = {
		fornecedor: inteiro(body.fornecedor),
		pedido: inteiro(body.pedido),
		nota: inteiro(body.nota),
		tipo: String(body.tipo || '').trim().toUpperCase(),
		gravidade: String(body.gravidade || '').trim().toUpperCase(),
		data: String(body.data || '').trim().slice(0, 10),
		descricao: String(body.descricao || '').trim(),
		plano_acao: String(body.plano_acao || '').trim(),
		prazo_plano: String(body.prazo_plano || '').trim().slice(0, 10) || null,
	};
	if (!(dados.fornecedor > 0)) problemas.push('Informe o fornecedor.');
	if (Number.isNaN(dados.pedido)) problemas.push('Pedido de compra inválido.');
	if (Number.isNaN(dados.nota)) problemas.push('Nota fiscal inválida.');
	if (!TIPOS[dados.tipo]) problemas.push('Escolha o tipo da ocorrência.');
	if (dados.tipo === 'NAO_CONFORMIDADE') {
		if (!GRAVIDADES[dados.gravidade]) problemas.push('Escolha a gravidade da não conformidade.');
	} else dados.gravidade = '';
	if (!dados.data) problemas.push('Informe a data da ocorrência.');
	else if (!dataValida(dados.data)) problemas.push('Data da ocorrência inválida.');
	else if (dados.data > hoje) problemas.push('A data da ocorrência não pode ser futura.');
	if (!dados.descricao) problemas.push('Descreva a ocorrência.');
	else if (dados.descricao.length > 5000) problemas.push('A descrição vai até 5.000 caracteres.');
	if (dados.plano_acao.length > 5000) problemas.push('O plano de ação vai até 5.000 caracteres.');
	if (dados.prazo_plano) {
		if (!dataValida(dados.prazo_plano)) problemas.push('Prazo do plano de ação inválido.');
		else if (dataValida(dados.data) && dados.prazo_plano < dados.data) problemas.push('O prazo do plano de ação não pode ser anterior à data da ocorrência.');
	}
	return { dados, problemas };
}

/**
 * Confere no banco o fornecedor, o pedido (do fornecedor) e a nota (do fornecedor). Acrescenta aos problemas.
 * Pedido e nota precisam ser de empresa liberada ao usuário, como nas buscas do formulário; o vínculo que já estava
 * gravado (`antes`) é mantido, para quem não vê aquela empresa poder alterar os outros campos.
 */
async function conferirVinculos(dados, problemas, req, antes = null) {
	const mantido = (campo) => !!antes && Number(antes[campo]) === dados[campo];
	if (dados.fornecedor > 0) {
		const [f] = await consultar(`SELECT CODIGO FROM ${PUB()}.cad_forn WHERE CODIGO = :c`, { c: dados.fornecedor });
		if (!f) problemas.push(`O fornecedor ${dados.fornecedor} não existe.`);
	}
	if (dados.pedido > 0) {
		const [p] = await consultar(`SELECT CODIGO, FORNECEDOR, FILIAL FROM ${PRI()}.cad_comp WHERE CODIGO = :c`, { c: dados.pedido });
		if (!p || (!mantido('pedido') && !await filiais.liberada(req, p.FILIAL))) problemas.push(`O pedido de compra ${dados.pedido} não existe ou é de uma empresa não liberada para você.`);
		else if (dados.fornecedor > 0 && Number(p.FORNECEDOR) !== dados.fornecedor) problemas.push(`O pedido de compra ${dados.pedido} é de outro fornecedor.`);
	}
	if (dados.nota > 0) {
		const [n] = await consultar(`SELECT CODIGO, CODIGO_CLI_FOR, CLI_FOR, NUMERO_NF, FILIAL FROM ${PRI()}.cad_nf WHERE CODIGO = :c`, { c: dados.nota });
		if (!n || (!mantido('nota') && !await filiais.liberada(req, n.FILIAL))) problemas.push('A nota fiscal escolhida não existe ou é de uma empresa não liberada para você.');
		else if (dados.fornecedor > 0 && (String(n.CLI_FOR) !== 'F' || Number(n.CODIGO_CLI_FOR) !== dados.fornecedor)) problemas.push(`A nota fiscal ${String(n.NUMERO_NF || '').trim()} é de outro fornecedor.`);
	}
}

/** Recalcula a avaliação dos fornecedores afetados, em segundo plano (com a avaliação desligada não faz nada). */
function recalcular(lista) {
	const vistos = new Set();
	for (const { fornecedor, data } of lista) {
		const chave = `${fornecedor}:${data}`;
		if (!(Number(fornecedor) > 0) || vistos.has(chave)) continue;
		vistos.add(chave);
		setImmediate(() => {
			require('../../services/compras/avaliacao_fornecedor/calculo').recalcularFornecedor(Number(fornecedor), data)
				.catch((e) => console.error('[fornecedor_ocorrencia] recálculo da avaliação:', e));
		});
	}
}

const BASE = () => `FROM ${PRI()}.fornecedor_ocorrencia o
	JOIN ${PUB()}.cad_forn f ON f.CODIGO = o.FORNECEDOR
	LEFT JOIN ${PRI()}.cad_nf n ON n.CODIGO = o.NOTA AND o.NOTA > 0
	LEFT JOIN ${PRI()}.cad_comp c ON c.CODIGO = o.PEDIDO AND o.PEDIDO > 0
	LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = o.USUARIO
	LEFT JOIN ${PUB()}.cad_vend ve ON ve.CODIGO = o.ENCERRADO_POR`;

const lista = (v, validos) => String(v || '').split(',').map((x) => x.trim().toUpperCase()).filter((x) => validos.includes(x));

function condicoes(q) {
	const where = ['1 = 1'];
	const repl = {};
	const palavras = String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 8);
	palavras.forEach((t, i) => {
		repl[`t${i}`] = `%${t.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
		const ou = [`f.RAZAO_SOCIAL LIKE :t${i}`, `f.NOME_FANTASIA LIKE :t${i}`, `f.CNPJ LIKE :t${i}`, `o.DESCRICAO LIKE :t${i}`, `o.PLANO_ACAO LIKE :t${i}`, `o.RESULTADO LIKE :t${i}`];
		if (/^\d+$/.test(t)) { repl[`n${i}`] = Number(t); ou.push(`o.ID = :n${i}`, `o.PEDIDO = :n${i}`, `o.FORNECEDOR = :n${i}`, `n.NUMERO_NF = :n${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	const tipos = lista(q.tipo, Object.keys(TIPOS));
	if (tipos.length) { where.push('o.TIPO IN (:tipos)'); repl.tipos = tipos; }
	const gravidades = lista(q.gravidade, Object.keys(GRAVIDADES));
	if (gravidades.length) { where.push('o.GRAVIDADE IN (:gravidades)'); repl.gravidades = gravidades; }
	const situacoes = lista(q.situacao, ['A', 'E']);
	if (situacoes.length) { where.push('o.SITUACAO IN (:situacoes)'); repl.situacoes = situacoes; }
	if (Number(q.fornecedor) > 0) { where.push('o.FORNECEDOR = :fornecedor'); repl.fornecedor = Number(q.fornecedor); }
	if (dataValida(q.data_inicio)) { where.push('o.DATA >= :di'); repl.di = q.data_inicio; }
	if (dataValida(q.data_fim)) { where.push('o.DATA <= :df'); repl.df = q.data_fim; }
	if (q.avancado) {
		const compilado = compilar(q.avancado, filtros.campos(), { permitido: () => true });
		if (compilado.sql) where.push(sqlComValores(compilado, (v) => principal.escape(v)));
	}
	return { where: where.join(' AND '), repl };
}

const ORDENACOES = {
	fornecedor: filtros.FORNECEDOR, data: 'o.DATA', tipo: 'o.TIPO', pedido: 'o.PEDIDO', prazo_plano: 'o.PRAZO_PLANO',
	situacao: 'o.SITUACAO', gravidade: "FIELD(o.GRAVIDADE, 'LEVE', 'MEDIA', 'GRAVE', 'GRAVISSIMA')", nota: 'n.NUMERO_NF',
	encerrada_em: 'o.ENCERRADO_EM', fornecedor_cidade: 'f.CIDADE', data_cadastro: 'o.DATA_CADASTRO',
};

const resumo = (t, n = 120) => {
	const s = String(t || '').replace(/\s+/g, ' ').trim();
	return s.length > n ? `${s.slice(0, n - 1)}…` : s;
};

function linha(l) {
	return {
		id: Number(l.id), codigo: Number(l.id),
		fornecedor: Number(l.fornecedor), fornecedor_nome: l.fornecedor_nome || '', fornecedor_razao: l.fornecedor_razao || '',
		fornecedor_documento: l.fornecedor_documento || '', fornecedor_cidade_uf: [l.fornecedor_cidade, l.fornecedor_uf].filter(Boolean).join('/'),
		pedido: Number(l.pedido) || 0, pedido_texto: Number(l.pedido) ? String(l.pedido) : '',
		// O vínculo pode ser com um orçamento de compra (ainda não virou pedido)
		pedido_rotulo: !Number(l.pedido) ? '' : l.pedido_situacao && !situacaoCompra.ehPedido(l.pedido_situacao, l.pedido_data) ? 'Orçamento' : 'Pedido',
		nota: Number(l.nota) || 0, nota_texto: Number(l.nota) ? [l.nota_serie, l.nota_numero].filter((x) => String(x || '').trim()).map((x) => String(x).trim()).join('-') : '',
		tipo: l.tipo, tipo_rotulo: TIPOS[l.tipo] || l.tipo, gravidade: l.gravidade || '', gravidade_rotulo: GRAVIDADES[l.gravidade] || '',
		eliminatoria: l.tipo === 'FRAUDE' || (l.tipo === 'NAO_CONFORMIDADE' && l.gravidade === 'GRAVISSIMA'),
		data: l.data, descricao: l.descricao || '', descricao_resumo: resumo(l.descricao),
		plano_acao: l.plano_acao || '', plano_resumo: resumo(l.plano_acao), prazo_plano: l.prazo_plano || null,
		resultado: l.resultado || '', resultado_resumo: resumo(l.resultado),
		atrasada: l.atrasada === 'S', situacao: l.situacao, situacao_rotulo: SITUACOES[l.situacao] || l.situacao,
		encerrada_em: l.encerrada_em || null, encerrada_por: l.encerrada_por || '',
		usuario_nome: l.usuario_nome || '', data_cadastro: l.data_cadastro || null,
	};
}

const COLUNAS_SQL = () => `o.ID id, o.FORNECEDOR fornecedor, ${filtros.FORNECEDOR} fornecedor_nome, TRIM(f.RAZAO_SOCIAL) fornecedor_razao,
	TRIM(f.CNPJ) fornecedor_documento, TRIM(f.CIDADE) fornecedor_cidade, TRIM(f.ESTADO) fornecedor_uf,
	o.PEDIDO pedido, c.SITUACAO pedido_situacao, IF(c.DATA_PEDIDO > '1900-01-01', DATE_FORMAT(c.DATA_PEDIDO, '%Y-%m-%d'), NULL) pedido_data, o.NOTA nota, n.NUMERO_NF nota_numero, n.SERIE nota_serie, o.TIPO tipo, o.GRAVIDADE gravidade,
	DATE_FORMAT(o.DATA, '%Y-%m-%d') data, o.DESCRICAO descricao, o.PLANO_ACAO plano_acao, o.RESULTADO resultado,
	DATE_FORMAT(o.PRAZO_PLANO, '%Y-%m-%d') prazo_plano, ${filtros.ATRASADO} atrasada, o.SITUACAO situacao,
	DATE_FORMAT(o.ENCERRADO_EM, '%Y-%m-%d %H:%i') encerrada_em, TRIM(ve.NOME) encerrada_por, TRIM(v.NOME) usuario_nome,
	DATE_FORMAT(o.DATA_CADASTRO, '%Y-%m-%d %H:%i') data_cadastro`;

module.exports.index = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSOES.consultar)) return;
		const q = req.query;
		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		if (limit === -1 && !await exigir(req, res, PERMISSOES.relatorios)) return;
		let cond;
		try {
			cond = condicoes(q);
		} catch (e) {
			if (e instanceof ErroFiltro) return res.status(422).json({ message: e.message, erros: [e.message] });
			throw e;
		}
		const [contagem] = await consultar(`SELECT COUNT(*) total ${BASE()} WHERE ${cond.where}`, cond.repl);
		const total = Number(contagem.total);
		const par = await config.parametros().catch(() => ({ ativa: false }));
		if (q.somente_total === '1') return res.json({ total, avaliacao_ativa: !!par.ativa });
		const catalogo = filtros.colunas();
		const pedidas = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas) : colunasGrid.colunasPadrao(catalogo);
		let ordem = `o.DATA DESC, o.ID DESC`;
		try {
			const pedida = JSON.parse(q.ordem || '[]')[0];
			const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
			if (pedida && ORDENACOES[pedida.campo]) ordem = `${ORDENACOES[pedida.campo]} ${direcao}, o.ID DESC`;
		} catch (e) { /* ordem inválida: padrão */ }
		const pagina = limit > 0 ? `LIMIT ${Math.min(limit, 1000)} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
		const linhas = await consultar(`SELECT ${COLUNAS_SQL()} ${BASE()} WHERE ${cond.where} ORDER BY ${ordem} ${pagina}`, cond.repl);
		res.json({ total, data: linhas.map(linha), colunas: pedidas, avaliacao_ativa: !!par.ativa });
	} catch (e) {
		console.error('[fornecedor_ocorrencia] listagem:', e);
		res.status(500).json({ message: 'Erro ao consultar as ocorrências de fornecedor.' });
	}
};

module.exports.filtros = (req, res) => filtros.catalogo(req, res);

async function ler(id) {
	const [l] = await consultar(`SELECT ${COLUNAS_SQL()} ${BASE()} WHERE o.ID = :id`, { id });
	return l ? linha(l) : null;
}

const br = (d) => (/^\d{4}-\d{2}-\d{2}/.test(String(d || '')) ? String(d).slice(0, 10).split('-').reverse().join('/') : '');

/** Campos do registro para o log (mesmos rótulos da tela). */
function paraLog(r) {
	if (!r) return null;
	return {
		fornecedor: r.fornecedor ? `${r.fornecedor} - ${r.fornecedor_nome}` : '', pedido: r.pedido || '', nota: r.nota_texto || '',
		tipo: TIPOS[r.tipo] || r.tipo, gravidade: GRAVIDADES[r.gravidade] || '', data: br(r.data), descricao: r.descricao,
		plano_acao: r.plano_acao, prazo_plano: br(r.prazo_plano), resultado: r.resultado || '', situacao: SITUACOES[r.situacao] || r.situacao,
	};
}

module.exports.show = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSOES.consultar)) return;
		const r = await ler(Number(req.params.id) || 0);
		if (!r) return res.status(404).json({ message: 'Ocorrência não encontrada.' });
		const par = await config.parametros().catch(() => ({ ativa: false }));
		res.json({ ...r, avaliacao_ativa: !!par.ativa });
	} catch (e) {
		console.error('[fornecedor_ocorrencia] leitura:', e);
		res.status(500).json({ message: 'Erro ao carregar a ocorrência.' });
	}
};

/** Contato do fornecedor (cadastro e o primeiro contato), só com a 002.01. */
async function contatoDoFornecedor(req, fornecedor) {
	if (!await helper.verificarPermissao(OUTRAS.fornecedor.codigo, req.userId)) return bloqueado(OUTRAS.fornecedor);
	const [f] = await consultar(`SELECT TRIM(TELEFONE) telefone, TRIM(CELULAR) celular, TRIM(EMAIL) email FROM ${PUB()}.cad_forn WHERE CODIGO = :fornecedor`, { fornecedor });
	const [c] = await consultar(`SELECT TRIM(NOME) nome, TRIM(TELEFONE) telefone, TRIM(CELULAR) celular, TRIM(EMAIL) email
		FROM ${PUB()}.for_cont WHERE FORNECEDOR = :fornecedor ORDER BY SEQUENCIA, CODIGO LIMIT 1`, { fornecedor });
	return { ...(f || {}), contato: c || null };
}

/** Classe e nota do mês (1029.01); null com a avaliação desligada. */
async function avaliacaoDoFornecedor(req, fornecedor, ativa) {
	if (!ativa) return null;
	if (!await helper.verificarPermissao(OUTRAS.avaliacao.codigo, req.userId)) return bloqueado(OUTRAS.avaliacao);
	const selos = await require('../../services/compras/avaliacao_fornecedor/selo').selosSeAtiva([fornecedor]);
	return selos ? require('./fornecedor').resumoSelo(selos.get(fornecedor)) : null;
}

/** Pedido ou orçamento ligado: situação e datas; de empresa (ou fornecedor) não liberada, só { restrito: true }. */
async function pedidoLigado(req, codigo) {
	if (!codigo) return null;
	const [k] = await consultar(`SELECT k.CODIGO codigo, k.SITUACAO situacao, IF(k.DATA_PEDIDO > '1900-01-01', DATE_FORMAT(k.DATA_PEDIDO, '%Y-%m-%d'), NULL) data_pedido,
			DATE_FORMAT(k.DATA_CADASTRO, '%Y-%m-%d') data, IF(k.DATA_RECEB > '1900-01-01', DATE_FORMAT(k.DATA_RECEB, '%Y-%m-%d'), NULL) previsao_entrega
		FROM ${PRI()}.cad_comp k WHERE k.CODIGO = :codigo${await orcRegras.visibilidade(req, 'k')}`, { codigo });
	if (!k) return { restrito: true };
	return { ...k, codigo: Number(k.codigo), pedido: situacaoCompra.ehPedido(k.situacao, k.data_pedido), situacao_nome: situacaoCompra.SITUACOES_COMPRA[k.situacao] || k.situacao };
}

async function notaLigada(req, codigo) {
	if (!codigo) return null;
	const [n] = await consultar(`SELECT n.CODIGO codigo, TRIM(n.NUMERO_NF) numero, TRIM(n.SERIE) serie, n.TOTAL_NF total, IF(n.CANCELADA = 'S', 'S', 'N') cancelada,
			IF(n.DATA_SAIDA_ENTRADA > '1900-01-01', DATE_FORMAT(n.DATA_SAIDA_ENTRADA, '%Y-%m-%d'), NULL) entrada
		FROM ${PRI()}.cad_nf n WHERE n.CODIGO = :codigo${await filiais.condicao(req, 'n.FILIAL')}`, { codigo });
	return n ? { ...n, codigo: Number(n.codigo), total: n.total === null ? null : Number(n.total) } : { restrito: true };
}

/** Ocorrências do mesmo fornecedor: totais (contando esta) e as 5 mais recentes, fora esta. */
async function outrasDoFornecedor(fornecedor, id) {
	const [t] = await consultar(`SELECT COUNT(*) total, SUM(SITUACAO = 'A') abertas FROM ${PRI()}.fornecedor_ocorrencia WHERE FORNECEDOR = :fornecedor`, { fornecedor });
	const linhas = await consultar(`SELECT ${COLUNAS_SQL()} ${BASE()} WHERE o.FORNECEDOR = :fornecedor AND o.ID <> :id ORDER BY o.DATA DESC, o.ID DESC LIMIT 5`, { fornecedor, id });
	return {
		total: Number(t.total) || 0, abertas: Number(t.abertas) || 0,
		ultimas: linhas.map(linha).map(({ id: codigo, tipo, gravidade_rotulo, eliminatoria, data, situacao, atrasada, descricao_resumo }) => ({ id: codigo, tipo, gravidade_rotulo, eliminatoria, data, situacao, atrasada, descricao_resumo })),
	};
}

/** GET /fornecedor_ocorrencia/:id/resumo — prévia da listagem e, com imprimir=1 (1030.05), o PDF da ocorrência. */
module.exports.resumo = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSOES.consultar)) return;
		if (req.query.imprimir === '1' && !await exigir(req, res, PERMISSOES.relatorios)) return;
		const r = await ler(Number(req.params.id) || 0);
		if (!r) return res.status(404).json({ message: 'Ocorrência não encontrada.' });
		const par = await config.parametros().catch(() => ({ ativa: false }));
		const [contato, avaliacao, pedidoDados, notaDados, outras] = await Promise.all([
			contatoDoFornecedor(req, r.fornecedor), avaliacaoDoFornecedor(req, r.fornecedor, !!par.ativa),
			pedidoLigado(req, r.pedido), notaLigada(req, r.nota), outrasDoFornecedor(r.fornecedor, r.id),
		]);
		res.json({ ...r, avaliacao_ativa: !!par.ativa, contato, avaliacao, pedido_dados: pedidoDados, nota_dados: notaDados, outras });
	} catch (e) {
		console.error('[fornecedor_ocorrencia] resumo:', e);
		res.status(500).json({ message: 'Erro ao carregar a prévia da ocorrência.' });
	}
};

async function validarTudo(req, antes = null) {
	const { dados, problemas } = validar(req.body || {});
	await conferirVinculos(dados, problemas, req, antes);
	return { dados, problemas };
}

module.exports.store = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSOES.novo)) return;
		const { dados, problemas } = await validarTudo(req);
		if (problemas.length) return res.status(422).json({ message: problemas.join(' '), erros: problemas });
		const [id] = await executar(`INSERT INTO ${PRI()}.fornecedor_ocorrencia
			(FORNECEDOR, PEDIDO, NOTA, TIPO, GRAVIDADE, DATA, DESCRICAO, PLANO_ACAO, PRAZO_PLANO, SITUACAO, USUARIO, DATA_CADASTRO)
			VALUES (:fornecedor, :pedido, :nota, :tipo, :gravidade, :data, :descricao, :plano_acao, :prazo_plano, 'A', :usuario, NOW())`,
		{ ...dados, usuario: Number(req.userId) || 0 });
		const depois = await ler(Number(id));
		await auditoria.registrar(req, { ...LOG, registroId: Number(id), acao: 'I', depois: paraLog(depois), descricao: `${TIPOS[dados.tipo]} - ${depois ? depois.fornecedor_nome : dados.fornecedor}` });
		recalcular([{ fornecedor: dados.fornecedor, data: dados.data }]);
		res.status(201).json(depois);
	} catch (e) {
		console.error('[fornecedor_ocorrencia] inclusão:', e);
		res.status(500).json({ message: 'Erro ao gravar a ocorrência.' });
	}
};

module.exports.update = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSOES.alterar)) return;
		const id = Number(req.params.id) || 0;
		const antes = await ler(id);
		if (!antes) return res.status(404).json({ message: 'Ocorrência não encontrada.' });
		if (antes.situacao === 'E') return res.status(409).json({ message: 'Esta ocorrência está encerrada. Para alterar, reabra o plano de ação (permissão Encerrar plano de ação, 1030.06).' });
		const { dados, problemas } = await validarTudo(req, antes);
		if (problemas.length) return res.status(422).json({ message: problemas.join(' '), erros: problemas });
		await executar(`UPDATE ${PRI()}.fornecedor_ocorrencia SET FORNECEDOR = :fornecedor, PEDIDO = :pedido, NOTA = :nota, TIPO = :tipo,
			GRAVIDADE = :gravidade, DATA = :data, DESCRICAO = :descricao, PLANO_ACAO = :plano_acao, PRAZO_PLANO = :prazo_plano WHERE ID = :id`, { ...dados, id });
		const depois = await ler(id);
		await auditoria.registrar(req, { ...LOG, registroId: id, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: `${TIPOS[dados.tipo]} - ${depois.fornecedor_nome}` });
		recalcular([{ fornecedor: antes.fornecedor, data: antes.data }, { fornecedor: dados.fornecedor, data: dados.data < antes.data ? dados.data : antes.data }]);
		res.json(depois);
	} catch (e) {
		console.error('[fornecedor_ocorrencia] alteração:', e);
		res.status(500).json({ message: 'Erro ao gravar a ocorrência.' });
	}
};

module.exports.destroy = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSOES.excluir)) return;
		const ids = [...new Set(String(req.params.id || '').split(',').map((x) => Number(x)).filter((x) => x > 0))];
		if (!ids.length) return res.status(422).json({ message: 'Escolha as ocorrências a excluir.' });
		const registros = [];
		for (const id of ids) {
			const r = await ler(id);
			if (r) registros.push(r);
		}
		if (!registros.length) return res.status(404).json({ message: 'Ocorrência não encontrada.' });
		// Tudo ou nada: com alguma encerrada entre as escolhidas, nenhuma é excluída
		const encerradas = registros.filter((r) => r.situacao === 'E');
		if (encerradas.length) {
			return res.status(409).json({
				message: `Nenhuma ocorrência foi excluída: ${encerradas.length === 1 ? 'a ocorrência abaixo está encerrada' : 'as ocorrências abaixo estão encerradas'} (o registro do resultado faz parte do histórico do fornecedor). Reabra antes de excluir, ou desmarque: ${encerradas.map((r) => `nº ${r.id} (${r.tipo_rotulo} de ${r.fornecedor_nome}, ${r.data.split('-').reverse().join('/')})`).join('; ')}.`,
				bloqueados: encerradas.map((r) => r.id),
			});
		}
		await executar(`DELETE FROM ${PRI()}.fornecedor_ocorrencia WHERE ID IN (:ids)`, { ids: registros.map((r) => r.id) });
		for (const r of registros) {
			await auditoria.registrar(req, { ...LOG, registroId: r.id, acao: 'E', antes: paraLog(r), descricao: `${r.tipo_rotulo} - ${r.fornecedor_nome}` });
		}
		recalcular(registros.map((r) => ({ fornecedor: r.fornecedor, data: r.data })));
		res.json({ message: registros.length === 1 ? 'Ocorrência excluída.' : `${registros.length} ocorrências excluídas.` });
	} catch (e) {
		console.error('[fornecedor_ocorrencia] exclusão:', e);
		res.status(500).json({ message: 'Erro ao excluir as ocorrências.' });
	}
};

module.exports.encerrar = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSOES.encerrar)) return;
		const id = Number(req.params.id) || 0;
		const antes = await ler(id);
		if (!antes) return res.status(404).json({ message: 'Ocorrência não encontrada.' });
		if (antes.situacao === 'E') return res.status(409).json({ message: 'Esta ocorrência já está encerrada.' });
		const resultado = String((req.body || {}).resultado || '').trim();
		if (!resultado) return res.status(422).json({ message: 'Informe o resultado do plano de ação para encerrar.', erros: ['Informe o resultado do plano de ação para encerrar.'] });
		if (resultado.length > 2000) return res.status(422).json({ message: 'O resultado vai até 2.000 caracteres.', erros: ['O resultado vai até 2.000 caracteres.'] });
		await executar(`UPDATE ${PRI()}.fornecedor_ocorrencia SET SITUACAO = 'E', ENCERRADO_EM = NOW(), ENCERRADO_POR = :usuario, RESULTADO = :resultado WHERE ID = :id`,
			{ id, usuario: Number(req.userId) || 0, resultado });
		const depois = await ler(id);
		await auditoria.registrar(req, { ...LOG, registroId: id, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: `Encerrada: ${antes.tipo_rotulo} - ${antes.fornecedor_nome}` });
		res.json(depois);
	} catch (e) {
		console.error('[fornecedor_ocorrencia] encerramento:', e);
		res.status(500).json({ message: 'Erro ao encerrar a ocorrência.' });
	}
};

module.exports.reabrir = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSOES.encerrar)) return;
		const id = Number(req.params.id) || 0;
		const antes = await ler(id);
		if (!antes) return res.status(404).json({ message: 'Ocorrência não encontrada.' });
		if (antes.situacao !== 'E') return res.status(409).json({ message: 'Esta ocorrência já está aberta.' });
		await executar(`UPDATE ${PRI()}.fornecedor_ocorrencia SET SITUACAO = 'A', ENCERRADO_EM = NULL, ENCERRADO_POR = 0 WHERE ID = :id`, { id });
		const depois = await ler(id);
		await auditoria.registrar(req, { ...LOG, registroId: id, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: `Reaberta: ${antes.tipo_rotulo} - ${antes.fornecedor_nome}` });
		res.json(depois);
	} catch (e) {
		console.error('[fornecedor_ocorrencia] reabertura:', e);
		res.status(500).json({ message: 'Erro ao reabrir a ocorrência.' });
	}
};

/**
 * Buscas do formulário (1030.01): pedidos de compra e notas de entrada do fornecedor escolhido, para ligar à ocorrência.
 * GET /fornecedor_ocorrencia/vinculos/pedidos?fornecedor=&texto=&offset=&limit=  (empresas liberadas ao usuário)
 * GET /fornecedor_ocorrencia/vinculos/notas?fornecedor=&pedido=&texto=&offset=&limit=
 */
module.exports.pedidos = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSOES.consultar)) return;
		const fornecedor = Number(req.query.fornecedor) || 0;
		if (!(fornecedor > 0)) return res.json({ total: 0, data: [] });
		const repl = { fornecedor };
		const filtrosSql = ['k.FORNECEDOR = :fornecedor'];
		const texto = String(req.query.texto || '').trim();
		if (texto) {
			repl.texto = `%${texto.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
			repl.numero = /^\d+$/.test(texto) ? Number(texto) : -1;
			filtrosSql.push('(k.CODIGO = :numero OR k.NUMERO LIKE :texto)');
		}
		const onde = `${filtrosSql.join(' AND ')}${await orcRegras.visibilidade(req, 'k')}`;
		const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
		const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 50);
		const de = `${PRI()}.cad_comp k LEFT JOIN ${PUB()}.cad_forn f ON f.CODIGO = k.FORNECEDOR`;
		const [{ total }] = await consultar(`SELECT COUNT(*) total FROM ${de} WHERE ${onde}`, repl);
		const linhas = await consultar(`SELECT k.CODIGO codigo, k.SITUACAO situacao, ${filtros.FORNECEDOR} fornecedor_nome,
				DATE_FORMAT(k.DATA_CADASTRO, '%Y-%m-%d') data, IF(k.DATA_PEDIDO > '1900-01-01', DATE_FORMAT(k.DATA_PEDIDO, '%Y-%m-%d'), NULL) data_pedido,
				IF(k.DATA_RECEB > '1900-01-01', DATE_FORMAT(k.DATA_RECEB, '%Y-%m-%d'), NULL) previsao_entrega
			FROM ${de} WHERE ${onde} ORDER BY k.CODIGO DESC LIMIT ${limit} OFFSET ${offset}`, repl);
		res.json({
			total: Number(total),
			data: linhas.map((l) => ({ ...l, codigo: Number(l.codigo), pedido: situacaoCompra.ehPedido(l.situacao, l.data_pedido), situacao_nome: situacaoCompra.SITUACOES_COMPRA[l.situacao] || l.situacao })),
		});
	} catch (e) {
		console.error('[fornecedor_ocorrencia] busca de pedidos:', e);
		res.status(500).json({ message: 'Erro ao buscar os pedidos de compra.' });
	}
};

module.exports.notas = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSOES.consultar)) return;
		const fornecedor = Number(req.query.fornecedor) || 0;
		if (!(fornecedor > 0)) return res.json({ total: 0, data: [] });
		const repl = { fornecedor };
		const filtrosSql = ["n.CLI_FOR = 'F'", 'n.CODIGO_CLI_FOR = :fornecedor', "n.CANCELADA <> 'S'"];
		const pedido = Number(req.query.pedido) || 0;
		if (pedido > 0) {
			repl.pedido = pedido;
			filtrosSql.push(`EXISTS (SELECT 1 FROM ${PRI()}.itens_ped_fatur i WHERE i.FATUR = n.CODIGO AND i.PEDIDO = :pedido AND i.COMP_VEND = 'C')`);
		}
		const texto = String(req.query.texto || '').trim();
		if (texto) {
			repl.texto = `%${texto.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
			filtrosSql.push('(n.NUMERO_NF LIKE :texto OR n.SERIE LIKE :texto)');
		}
		const visiveis = await filiais.condicao(req, 'n.FILIAL');
		if (visiveis) filtrosSql.push(String(visiveis).replace(/^\s*AND\s+/i, ''));
		const onde = filtrosSql.join(' AND ');
		const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
		const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 50);
		const [{ total }] = await consultar(`SELECT COUNT(*) total FROM ${PRI()}.cad_nf n WHERE ${onde}`, repl);
		const linhas = await consultar(`SELECT n.CODIGO codigo, TRIM(n.NUMERO_NF) numero, TRIM(n.SERIE) serie,
				IF(n.DATA_SAIDA_ENTRADA > '1900-01-01', DATE_FORMAT(n.DATA_SAIDA_ENTRADA, '%Y-%m-%d'), NULL) entrada, n.TOTAL_NF total
			FROM ${PRI()}.cad_nf n WHERE ${onde} ORDER BY n.DATA_SAIDA_ENTRADA DESC, n.CODIGO DESC LIMIT ${limit} OFFSET ${offset}`, repl);
		res.json({ total: Number(total), data: linhas.map((l) => ({ ...l, codigo: Number(l.codigo), total: l.total === null ? null : Number(l.total) })) });
	} catch (e) {
		console.error('[fornecedor_ocorrencia] busca de notas:', e);
		res.status(500).json({ message: 'Erro ao buscar as notas fiscais.' });
	}
};

module.exports.validar = validar;
module.exports.PERMISSOES = PERMISSOES;
