const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const filiais = require('../../utils/filiais_usuario');
const bancoEmpresa = require('../../utils/banco_empresa');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const { TIPOS: TIPOS_PRODUTO } = require('../../utils/produto_tipos');
const { arredondar } = require('../precos/calculo');
const movimento = require('../estoque/movimento');
const custo = require('./inventario_custo');
const filtros = require('../../controllers/contabil/inventario_filtros');
const { ORIGENS } = require('../../controllers/compra/produto_filtros');

/** Origem fiscal do produto (cad_prod.ORIGEM) com código e nome, ex.: "0 - Nacional"; vazio quando não preenchida. */
const origemProduto = (v) => {
	const c = v === null || v === undefined ? '' : String(v).trim();
	return c === '' ? '' : (ORIGENS[c] || c);
};

/*
 * Contábil e Escrita > Inventário > Inventários (SAX desktop: CONTABIL/Inventarios.pas, _Shared/CadInventario.pas,
 * CONTABIL/DigitInvent.pas e CONTABIL/RelInventario.pas, com as correções do commit eb2b31c2e do desktop): regras,
 * sem HTTP.
 *
 * Tabelas (banco principal):
 *   inventarios       o inventário da empresa: CODIGO (número mostrado; único com a FILIAL), ID (chave; as rotas usam
 *                     o ID), datas de cadastro, inicial e final, custo base (M médio, U último custo) e a situação
 *                     (A aberto, E encerrado, X erro na geração, que fica com CODIGO 0);
 *   itens_inventario  produto, quantidade, custo médio e custo digitado (CUSTO_DIGIT, o que vale no livro), ligados pela
 *                     empresa e pelo número (INVENTARIO = CODIGO, ou o ID no inventário com erro);
 *   mvto_produtos     TIPO I = diferenças do bloco K280 (CHAVE_MVTO = número do inventário), gravadas e apagadas só
 *                     pela rotina única de estoque (services/estoque/movimento.js);
 *   mvto_custo_inventario  custo fiscal de cada movimento percorrido na geração (services/contabil/inventario_custo.js).
 *
 * Regras:
 *   - geração (CadInventario corrigido): empresa liberada, ao menos um tipo de produto, data final até hoje,
 *     multiplicador maior que zero; bloqueada com inventário aberto ou com erro na empresa e com data final igual ou
 *     anterior à de outro inventário da empresa; data inicial = data final do anterior + 1 (sem anterior, a informada);
 *     tudo numa transação: grava com SITUACAO X e CODIGO 0, os itens e o custo fiscal, e no fim CODIGO = ID e
 *     SITUACAO A (um erro desfaz tudo, sem sobrar inventário com erro);
 *   - itens (DigitInvent): só no inventário aberto; quantidade maior que zero (unidade não fracionável, só inteira);
 *     produto indexado grava o custo × índice (parametros.INDICE; 0 vale 1, sem correção); na inclusão o custo médio é
 *     o último custo do produto (× índice se indexado);
 *   - encerrar só aberto e sem item negativo; reabrir só encerrado e sem outro aberto na empresa; corrigir custos
 *     (último custo, × índice se indexado, 5 casas) e zerar negativos só no aberto; diferenças do K280 só no
 *     encerrado e com um inventário anterior;
 *   - exclusão tudo ou nada, nunca de encerrado (409).
 * As regras quebradas viram ErroInventario com o tipo do problema.
 */

const { SITUACOES, TIPOS_CUSTO, SQL, dataSql } = filtros;
const TIPOS_PADRAO = [1, 7, 8];
// Tipos de produto do bloco K280 (Inventarios.pas): matéria-prima, produto acabado e para revenda
const TIPOS_K280 = [1, 7, 8];
const MAX_EXCLUSAO = 200;
const MAX_ITENS_PAGINA = 1000;

/** Regra não atendida. tipo: 'invalido' | 'nao_encontrado' | 'em_uso' | 'bloqueado'. */
class ErroInventario extends Error {
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const consultar = (sql, replacements, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements, transaction) => principal.query(sql, { replacements, transaction });
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const inteiro = (valor) => (/^\s*\d+\s*$/.test(String(valor ?? '')) ? parseInt(valor, 10) : NaN);
const texto = (v) => String(v ?? '').trim();
const n = (v) => Number(v) || 0;
const dataBr = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const dinheiro = (v) => n(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const quantidadeBr = (v) => n(v).toLocaleString('pt-BR', { maximumFractionDigits: 7 });
const custoBr = (v) => n(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 7 });
const emLotes = custo.emLotes;

/** Número: aceita 1.234,56 e 1234.56; NaN se não for número. */
function lerNumero(v) {
	if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
	const t = texto(v);
	if (!t) return NaN;
	const valor = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
	return Number.isFinite(valor) ? valor : NaN;
}

/** Data AAAA-MM-DD válida entre 1901 e 2099; null se não for. */
function lerData(v) {
	const t = texto(v).slice(0, 10);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return null;
	const d = new Date(`${t}T12:00:00Z`);
	if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== t) return null;
	const ano = Number(t.slice(0, 4));
	return ano > 1900 && ano < 2100 ? t : null;
}

/** Data AAAA-MM-DD somada de dias, meses ou anos (o dia que não existe no mês vai para o último, como o IncYear). */
function somarData(data, { dias = 0, anos = 0 } = {}) {
	const [a, m, d] = data.split('-').map(Number);
	if (anos) {
		const ultimo = new Date(Date.UTC(a + anos, m, 0)).getUTCDate();
		return `${a + anos}-${String(m).padStart(2, '0')}-${String(Math.min(d, ultimo)).padStart(2, '0')}`;
	}
	const x = new Date(Date.UTC(a, m - 1, d + dias));
	return x.toISOString().slice(0, 10);
}

/** Índice dos produtos indexados (parametros.INDICE): o valor gravado e o que vale no cálculo (0 vale 1, sem correção). */
async function indice(transaction) {
	try {
		const [p] = await consultar('SELECT INDICE indice FROM parametros LIMIT 1', {}, transaction);
		const valor = p ? n(p.indice) : 0;
		return { parametro: valor, fator: valor > 0 ? valor : 1 };
	} catch (e) {
		return { parametro: 0, fator: 1 };
	}
}

const SELECT_BASE = () => `i.ID id, i.CODIGO codigo_banco, ${SQL.NUMERO} numero, i.FILIAL filial, ${SQL.EMPRESA} empresa,
	${dataSql('i.DATA_CADASTRO')} data_cadastro, ${dataSql('i.DATA_INICIAL')} data_inicial, ${dataSql('i.DATA_FINAL')} data_final,
	i.SITUACAO situacao, i.TIPO_CUSTO_BASE tipo_custo, ${SQL.ITENS} itens, ${SQL.VALOR_TOTAL} valor_total, ${SQL.NEGATIVOS} negativos`;
const FROM = () => 'inventarios i LEFT JOIN empresas e ON e.FILIAL = i.FILIAL';

const ORDENACOES = {
	codigo: [SQL.NUMERO],
	empresa: ['i.FILIAL'],
	data_cadastro: ['i.DATA_CADASTRO'],
	data_inicial: ['i.DATA_INICIAL'],
	data_final: ['i.DATA_FINAL'],
	situacao: ['i.SITUACAO'],
	tipo_custo: ['i.TIPO_CUSTO_BASE'],
	itens: ['itens'],
	valor_total: ['valor_total'],
	negativos: ['negativos'],
};

function formatar(l) {
	const situacao = SITUACOES[l.situacao] ? l.situacao : 'A';
	const tipoCusto = l.tipo_custo === 'U' ? 'U' : 'M';
	return {
		id: Number(l.id) || 0,
		codigo: Number(l.numero) || 0,
		filial: Number(l.filial) || 0,
		empresa: l.empresa ? String(l.empresa).trim() : '',
		data_cadastro: l.data_cadastro || null,
		data_inicial: l.data_inicial || null,
		data_final: l.data_final || null,
		situacao,
		situacao_nome: SITUACOES[situacao],
		tipo_custo: tipoCusto,
		tipo_custo_nome: TIPOS_CUSTO[tipoCusto],
		itens: Number(l.itens) || 0,
		valor_total: Math.round(n(l.valor_total) * 100) / 100,
		negativos: Number(l.negativos) || 0,
		...Object.fromEntries(Object.entries(l).filter(([k]) => k.startsWith('col_'))),
	};
}

function ordenacao(ordemPedida, extras) {
	const desempate = 'i.ID DESC';
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo].map((c) => `${c} ${direcao}`).join(', ')}, ${desempate}`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, ${desempate}`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return `i.DATA_FINAL DESC, ${desempate}`;
}

/**
 * Condição da busca rápida (como a do desktop): número do inventário, data dd/mm/aaaa (dentro do período ou de
 * cadastro) ou texto (razão social, nome reduzido ou fantasia da empresa, situação por extenso).
 */
function condicaoTexto(valor) {
	const t = texto(valor);
	if (!t) return null;
	const m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
	if (m) {
		const data = lerData(`${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`);
		if (data) return { sql: '(:busca_data BETWEEN i.DATA_INICIAL AND i.DATA_FINAL OR i.DATA_CADASTRO = :busca_data)', repl: { busca_data: data } };
	}
	if (/^\d{1,10}$/.test(t)) return { sql: `${SQL.NUMERO} = :busca_num`, repl: { busca_num: Number(t) } };
	const like = `%${t.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
	return {
		sql: `(e.RAZAO_SOCIAL LIKE :busca_texto OR e.NOME_REDUZ LIKE :busca_texto OR e.NOME_FANTASIA LIKE :busca_texto
			OR ${SQL.SITUACAO_NOME} LIKE :busca_texto)`,
		repl: { busca_texto: like },
	};
}

/** Condição (WHERE) e valores da listagem; usada também pela exportação. */
async function condicaoListagem(req, q, { permitido }) {
	const where = ['i.ID > 0'];
	let repl = {};
	const filial = inteiro(q.filial);
	if (filial >= 0) {
		where.push('i.FILIAL = :filial');
		repl.filial = filial;
	}
	const situacoes = [...new Set(String(q.situacao || '').split(',').map((s) => s.trim().toUpperCase()).filter((s) => SITUACOES[s]))];
	if (situacoes.length) {
		where.push('i.SITUACAO IN (:situacoes)');
		repl.situacoes = situacoes;
	}
	const dataInicial = lerData(q.data_inicial);
	const dataFinal = lerData(q.data_final);
	if (dataInicial) {
		where.push('i.DATA_FINAL >= :data_inicial');
		repl.data_inicial = dataInicial;
	}
	if (dataFinal) {
		where.push('i.DATA_FINAL <= :data_final');
		repl.data_final = dataFinal;
	}
	const ids = String(q.ids || '').split(',').map(inteiro).filter((c) => c > 0).slice(0, 1000);
	if (ids.length) {
		where.push('i.ID IN (:ids)');
		repl.ids = ids;
	}
	const busca = condicaoTexto(q.texto);
	if (busca) {
		where.push(`(${busca.sql})`);
		repl = { ...repl, ...busca.repl };
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => principal.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroInventario('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	return { condicao: where.join(' AND ') + (await filiais.condicao(req, 'i.FILIAL')), repl };
}

/** Listagem: busca, empresa, situação, período da data final, filtro avançado, colunas escolhidas, ordem e página. */
async function listar(req, q, { permitido }) {
	const { condicao, repl } = await condicaoListagem(req, q, { permitido });
	const [{ total }] = await consultar(`SELECT COUNT(*) total FROM ${FROM()} WHERE ${condicao}`, repl);
	if (String(q.somente_total) === '1') return { total: Number(total) || 0 };

	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? ` LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT ${SELECT_BASE()}${extras.map((c) => `, ${catalogo[c].sql} \`col_${c}\``).join('')}
		FROM ${FROM()} WHERE ${condicao} ORDER BY ${ordenacao(q.ordem, extras)}${pagina}`, repl);
	return { total: Number(total) || 0, data: linhas.map(formatar) };
}

/** Inventário visível ao usuário (empresa liberada); null se não existir ou não for liberado. */
async function lerSimples(req, id, transaction) {
	const cond = await filiais.condicao(req, 'i.FILIAL');
	const [linha] = await consultar(`SELECT ${SELECT_BASE()} FROM ${FROM()} WHERE i.ID = :id ${cond}`, { id }, transaction);
	return linha ? formatar(linha) : null;
}

async function lerOuFalhar(req, idPedido, transaction) {
	const id = inteiro(idPedido);
	const registro = id > 0 ? await lerSimples(req, id, transaction) : null;
	if (!registro) throw new ErroInventario('nao_encontrado', `Inventário não encontrado${id > 0 ? ` (ID ${id})` : ''}.`);
	return registro;
}

/** Totais do inventário: itens, valor, negativos, zerados e diferenças do K280 gravadas. */
async function totais(inv, transaction) {
	const [t] = await consultar(`SELECT COUNT(*) itens, COALESCE(SUM(QUANTIDADE * CUSTO_DIGIT), 0) valor_total,
		COALESCE(SUM(QUANTIDADE < 0), 0) negativos, COALESCE(SUM(QUANTIDADE = 0), 0) zerados, COALESCE(SUM(QUANTIDADE > 0), 0) positivos
		FROM itens_inventario WHERE FILIAL = :filial AND INVENTARIO = :numero`, { filial: inv.filial, numero: inv.codigo }, transaction);
	const [k] = await consultar("SELECT COUNT(*) qtd FROM mvto_produtos WHERE TIPO = 'I' AND CHAVE_MVTO = :numero", { numero: inv.codigo }, transaction);
	return {
		itens: Number(t && t.itens) || 0,
		valor_total: Math.round(n(t && t.valor_total) * 100) / 100,
		negativos: Number(t && t.negativos) || 0,
		zerados: Number(t && t.zerados) || 0,
		positivos: Number(t && t.positivos) || 0,
		diferencas_k280: Number(k && k.qtd) || 0,
	};
}

/** GET /contabil_inventario/:id — cabeçalho com os totais. */
async function ler(req, id) {
	const inv = await lerOuFalhar(req, id);
	return { ...inv, ...(await totais(inv)), bloqueio: motivoBloqueio(inv) };
}

/** Motivo de os itens não poderem ser alterados; null se podem. */
function motivoBloqueio(inv) {
	if (inv.situacao === 'E') return `O inventário ${inv.codigo} está encerrado: reabra-o para alterar os itens.`;
	if (inv.situacao === 'X') return `O inventário ${inv.codigo} ficou com erro na geração: exclua-o e gere de novo.`;
	return null;
}

/** Inventário anterior da empresa (data final antes da deste, sem erro na geração); null se não houver. */
async function anteriorDe(inv, transaction) {
	const [a] = await consultar(`SELECT ID id, ${SQL.NUMERO} numero, ${dataSql('i.DATA_FINAL')} data_final FROM inventarios i
		WHERE i.FILIAL = :filial AND i.ID <> :id AND i.SITUACAO <> 'X' AND i.DATA_FINAL < :data_final
		ORDER BY i.DATA_FINAL DESC, i.ID DESC LIMIT 1`, { filial: inv.filial, id: inv.id, data_final: inv.data_final }, transaction);
	return a ? { id: Number(a.id), codigo: Number(a.numero), data_final: a.data_final } : null;
}

const PRODUTO_PUB = (pub) => `LEFT JOIN ${pub}.cad_prod p ON p.CODIGO = it.PRODUTO`;
// Unidade de fator 1 (a do livro, como o RelInventario e o DigitInvent): a primeira, para não repetir o item
const unidadeFator1 = (pub, coluna) => `(SELECT u.${coluna} FROM ${pub}.unid_prod u WHERE u.PRODUTO = it.PRODUTO
	AND ROUND(u.FATOR_VAL, 6) = 1 AND ROUND(u.FATOR_QTDE, 6) = 1 ORDER BY u.ITEM LIMIT 1)`;

/** GET /contabil_inventario/:id/resumo — o cabeçalho, o inventário anterior e os 5 itens de maior valor. */
async function resumo(req, id) {
	const registro = await ler(req, id);
	const pub = bancoEmpresa.banco('publico');
	const { fator } = await indice();
	const [anterior, maiores] = [await anteriorDe(registro), await consultar(`SELECT it.PRODUTO produto, TRIM(p.DESCRICAO) descricao,
		${unidadeFator1(pub, 'SIGLA')} unidade, p.INDEXADO indexado,
		it.QUANTIDADE quantidade, it.CUSTO_DIGIT custo_digit, (it.QUANTIDADE * it.CUSTO_DIGIT) total
		FROM itens_inventario it ${PRODUTO_PUB(pub)}
		WHERE it.FILIAL = :filial AND it.INVENTARIO = :numero ORDER BY total DESC, it.PRODUTO LIMIT 5`, { filial: registro.filial, numero: registro.codigo })];
	return {
		...registro,
		anterior,
		maiores: maiores.map((m) => ({
			produto: Number(m.produto), descricao: m.descricao || '', unidade: m.unidade || '', indexado: m.indexado === 'S',
			quantidade: n(m.quantidade), custo: m.indexado === 'S' ? arredondar(n(m.custo_digit) / fator, 7) : n(m.custo_digit),
			custo_digit: n(m.custo_digit), total: Math.round(n(m.total) * 100) / 100,
		})),
	};
}

const ESTOQUES = { positivo: 'it.QUANTIDADE > 0', negativo: 'it.QUANTIDADE < 0', zerado: 'it.QUANTIDADE = 0' };
const ORDENS_ITENS = {
	descricao: ['p.DESCRICAO', 'it.PRODUTO'],
	codigo: ['it.PRODUTO'],
	quantidade: ['it.QUANTIDADE', 'it.PRODUTO'],
	total: ['(it.QUANTIDADE * it.CUSTO_DIGIT)', 'it.PRODUTO'],
};

/** Ordem dos itens: "descricao" | "codigo" | "quantidade" | "total" ou [{ campo, ordem }] (JSON da grid). */
function ordenacaoItens(pedida, direcaoPedida) {
	let campo = texto(pedida) || 'descricao';
	let direcao = String(direcaoPedida || '').toLowerCase() === 'desc' ? 'DESC' : null;
	if (campo.startsWith('[')) {
		try {
			const p = JSON.parse(campo)[0] || {};
			campo = p.campo;
			direcao = String(p.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		} catch (e) { campo = 'descricao'; }
	}
	if (!ORDENS_ITENS[campo]) campo = 'descricao';
	// Quantidade e total: do maior para o menor, salvo pedido
	if (!direcao) direcao = ['quantidade', 'total'].includes(campo) ? 'DESC' : 'ASC';
	return ORDENS_ITENS[campo].map((c, i) => `${c} ${i === 0 ? direcao : 'ASC'}`).join(', ');
}

/** Busca dos itens: código do produto ou palavras na descrição, referência ou nº do fabricante. */
function condicaoBuscaItens(valor) {
	const t = texto(valor);
	if (!t) return null;
	const palavras = t.split(/\s+/).filter(Boolean).slice(0, 8);
	const repl = {};
	const partes = palavras.map((p, i) => {
		repl[`busca_${i}`] = `%${p.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
		return `(p.DESCRICAO LIKE :busca_${i} OR p.REFERENCIA LIKE :busca_${i} OR p.NUM_FABRICANTE LIKE :busca_${i})`;
	});
	let sql = `(${partes.join(' AND ')})`;
	if (/^\d{1,10}$/.test(t)) {
		sql = `(it.PRODUTO = :busca_codigo OR ${sql})`;
		repl.busca_codigo = Number(t);
	}
	return { sql, repl };
}

/**
 * GET /contabil_inventario/:id/itens — itens paginados (busca, estoque, ordem). custo = o digitado na tela (custo
 * gravado ÷ índice no produto indexado); total = quantidade × custo gravado.
 */
async function itens(req, id, q = {}) {
	const inv = await lerOuFalhar(req, id);
	const pub = bancoEmpresa.banco('publico');
	const where = ['it.FILIAL = :filial', 'it.INVENTARIO = :numero'];
	let repl = { filial: inv.filial, numero: inv.codigo };
	if (ESTOQUES[q.estoque]) where.push(ESTOQUES[q.estoque]);
	const busca = condicaoBuscaItens(q.texto);
	if (busca) {
		where.push(busca.sql);
		repl = { ...repl, ...busca.repl };
	}
	const condicao = where.join(' AND ');
	const [t] = await consultar(`SELECT COUNT(*) total, COALESCE(SUM(it.QUANTIDADE * it.CUSTO_DIGIT), 0) valor_total
		FROM itens_inventario it ${PRODUTO_PUB(pub)} WHERE ${condicao}`, repl);
	const total = Number(t && t.total) || 0;
	const valorTotal = Math.round(n(t && t.valor_total) * 100) / 100;
	if (String(q.somente_total) === '1') return { total, valor_total: valorTotal };

	const limite = q.limit === undefined ? 100 : Math.min(parseInt(q.limit, 10) || 0, MAX_ITENS_PAGINA);
	const pagina = limite > 0 ? ` LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const { fator } = await indice();
	const linhas = await consultar(`SELECT it.PRODUTO produto, TRIM(p.DESCRICAO) descricao, TRIM(p.REFERENCIA) referencia,
		TRIM(p.NUM_FABRICANTE) num_fabricante, ${unidadeFator1(pub, 'SIGLA')} unidade, ${unidadeFator1(pub, 'FRACIONAVEL')} fracionavel,
		TRIM(cf.NCM) ncm, p.ORIGEM origem, p.GRUPO grupo, TRIM(g.NOME) grupo_nome, p.SUBGRUPO subgrupo, TRIM(s.DESCRICAO) subgrupo_nome,
		p.INDEXADO indexado, p.ULT_CUSTO ult_custo, IF(p.CODIGO IS NULL, 'N', 'S') existe,
		it.QUANTIDADE quantidade, it.CUSTO_DIGIT custo_digit, it.CUSTO_MEDIO custo_medio
		FROM itens_inventario it ${PRODUTO_PUB(pub)}
		LEFT JOIN ${pub}.cad_pgru g ON g.CODIGO = p.GRUPO
		LEFT JOIN ${pub}.subgrupos s ON s.COD_GRUPO = p.GRUPO AND s.CODIGO = p.SUBGRUPO
		LEFT JOIN ${pub}.class_fiscal cf ON cf.CODIGO = p.CLASS_FISCAL
		WHERE ${condicao} ORDER BY ${ordenacaoItens(q.ordem, q.direcao)}${pagina}`, repl);
	return {
		total,
		valor_total: valorTotal,
		inventario: { id: inv.id, codigo: inv.codigo, filial: inv.filial, situacao: inv.situacao },
		indice: fator,
		data: linhas.map((l) => {
			const indexado = l.indexado === 'S';
			const custoDigit = n(l.custo_digit);
			return {
				produto: Number(l.produto),
				descricao: l.descricao || (l.existe === 'S' ? '' : '(produto excluído do cadastro)'),
				referencia: l.referencia || l.num_fabricante || '',
				num_fabricante: l.num_fabricante || '',
				unidade: l.unidade || '',
				ncm: l.ncm || '',
				origem: origemProduto(l.origem),
				grupo: Number(l.grupo) || 0,
				grupo_nome: l.grupo_nome || '',
				subgrupo: Number(l.subgrupo) || 0,
				subgrupo_nome: l.subgrupo_nome || '',
				indexado,
				fracionavel: l.fracionavel !== 'N',
				quantidade: n(l.quantidade),
				custo: indexado ? arredondar(custoDigit / fator, 7) : custoDigit,
				custo_digit: custoDigit,
				custo_medio: n(l.custo_medio),
				ult_custo: n(l.ult_custo),
				total: Math.round(n(l.quantidade) * custoDigit * 100) / 100,
			};
		}),
	};
}

/** Empresas liberadas com as casas decimais da quantidade e do valor unitário. */
async function empresasLiberadas(req) {
	const cond = await filiais.condicao(req, 'e.FILIAL');
	const linhas = await consultar(`SELECT e.FILIAL filial, ${SQL.EMPRESA} nome, e.DECIMAL_PROD_QTDE qtde, e.DECIMAL_PROD_UNIT unit
		FROM empresas e WHERE e.FILIAL > 0 ${cond} ORDER BY e.FILIAL`, {});
	return linhas.map((l) => ({ filial: Number(l.filial), nome: l.nome ? String(l.nome).trim() : '', qtde: l.qtde, unit: l.unit }));
}

/** Casas decimais da empresa (DECIMAL_PROD_QTDE/UNIT, de 0 a 7); em branco, o padrão. */
const casas = (v, padrao) => (v === null || v === undefined || v === '' ? padrao : Math.max(0, Math.min(7, Number(v) || 0)));

/**
 * GET /contabil_inventario/opcoes — empresas liberadas, tipos de produto (o padrão do desktop: 1, 7 e 8), o índice dos
 * produtos indexados e as casas decimais de cada empresa.
 */
async function opcoes(req) {
	const [empresas, ind] = [await empresasLiberadas(req), await indice()];
	return {
		empresas: empresas.map((e) => ({ filial: e.filial, nome: e.nome, valor: e.filial, texto: `${e.filial}${e.nome ? ` - ${e.nome}` : ''}` })),
		filial_inicial: empresas.length === 1 ? empresas[0].filial : 0,
		tipos_produto: Object.entries(TIPOS_PRODUTO).map(([codigo, nome]) => ({ codigo: Number(codigo), nome })),
		tipos_padrao: TIPOS_PADRAO,
		tipos_custo: Object.entries(TIPOS_CUSTO).map(([valor, texto]) => ({ valor, texto })),
		indice: ind.fator,
		indice_parametro: ind.parametro,
		decimais: Object.fromEntries(empresas.map((e) => [e.filial, { qtde: casas(e.qtde, 2), unit: casas(e.unit, 2) }])),
		hoje: hoje(),
	};
}

/** Inventários da empresa que impedem gerar outro (aberto, com erro, data final igual ou posterior). */
async function bloqueiosDaGeracao(filial, dataFinal, transaction, { travar = false } = {}) {
	const linhas = await consultar(`SELECT ID id, CODIGO codigo, SITUACAO situacao, ${dataSql('DATA_FINAL')} data_final FROM inventarios
		WHERE FILIAL = :filial ORDER BY DATA_FINAL DESC, ID DESC${travar ? ' FOR UPDATE' : ''}`, { filial }, transaction);
	const bloqueios = [];
	const aberto = linhas.find((l) => l.situacao === 'A');
	if (aberto) bloqueios.push(`O inventário código ${aberto.codigo}, desta empresa, está aberto. Encerre-o (ou exclua-o) antes de gerar outro.`);
	const comErro = linhas.find((l) => l.situacao === 'X');
	if (comErro) bloqueios.push(`Há um inventário desta empresa com erro na geração (data final ${dataBr(comErro.data_final)}). Exclua-o em Inventários antes de gerar outro.`);
	if (dataFinal && linhas.some((l) => l.data_final && l.data_final >= dataFinal)) {
		bloqueios.push(`Já existe inventário desta empresa com data final igual ou posterior a ${dataBr(dataFinal)} (último: ${dataBr(linhas[0].data_final)}).`);
	}
	// Anterior = o último da empresa pela data final (como o desktop)
	const ultimo = linhas[0];
	const anterior = ultimo ? { id: Number(ultimo.id), codigo: Number(ultimo.codigo) > 0 ? Number(ultimo.codigo) : Number(ultimo.id), data_final: ultimo.data_final } : null;
	return { bloqueios, anterior };
}

/** GET /contabil_inventario/preparar?filial=&data_final= — o que a tela precisa antes de gerar. */
async function preparar(req, q) {
	const filial = inteiro(q.filial);
	if (!(filial > 0)) throw new ErroInventario('invalido', 'Escolha a empresa.');
	if (!(await filiais.liberada(req, filial))) throw new ErroInventario('invalido', `A empresa ${filial} não está liberada para você (Colaboradores > Liberação de filial).`);
	const dataFinal = lerData(q.data_final);
	const { bloqueios, anterior } = await bloqueiosDaGeracao(filial, dataFinal);
	let dataInicial = null;
	if (anterior && anterior.data_final) dataInicial = somarData(anterior.data_final, { dias: 1 });
	else if (dataFinal) dataInicial = somarData(dataFinal, { anos: -1 });
	return { anterior, data_inicial: dataInicial, pede_data_inicial: !(anterior && anterior.data_final), bloqueios };
}

/** Lê e valida o corpo da geração; devolve os dados ou lança ErroInventario('invalido') com a lista completa. */
async function validarGeracao(req, corpo) {
	const c = corpo || {};
	const problemas = [];
	const filial = inteiro(c.filial);
	if (!(filial > 0)) problemas.push('Escolha a empresa.');
	else {
		const [empresa] = await consultar('SELECT FILIAL FROM empresas WHERE FILIAL = :filial', { filial });
		if (!empresa) problemas.push(`A empresa ${filial} não existe.`);
		else if (!(await filiais.liberada(req, filial))) problemas.push(`A empresa ${filial} não está liberada para você (Colaboradores > Liberação de filial).`);
	}
	const dataFinal = lerData(c.data_final);
	if (!dataFinal) problemas.push('Informe a data final do inventário.');
	else if (dataFinal > hoje()) problemas.push('A data final não pode ser posterior à data de hoje.');
	const dataCadastro = lerData(c.data_cadastro) || hoje();
	const tipos = [...new Set((Array.isArray(c.tipos) ? c.tipos : String(c.tipos ?? '').split(','))
		.map((t) => inteiro(t)).filter((t) => TIPOS_PRODUTO[t] !== undefined))];
	if (!tipos.length) problemas.push('Marque ao menos um tipo de produto.');
	const tipoCusto = String(c.tipo_custo || 'M').toUpperCase();
	if (!TIPOS_CUSTO[tipoCusto]) problemas.push('Escolha o custo base: custo médio ou último custo.');
	const multiplicador = texto(c.multiplicador) === '' ? 1 : lerNumero(c.multiplicador);
	if (!(multiplicador > 0)) problemas.push('Informe um multiplicador maior que zero.');
	if (problemas.length) throw new ErroInventario('invalido', problemas.join(' '), { erros: problemas });
	return { filial, dataFinal, dataCadastro, dataInicialInformada: lerData(c.data_inicial), tipos, tipoCusto, multiplicador };
}

/**
 * POST /contabil_inventario — gera o inventário (CadInventario corrigido), numa transação. Devolve o inventário com os
 * totais e o que a geração usou (para o log).
 */
async function gerar(req, corpo) {
	const d = await validarGeracao(req, corpo);
	const resultado = await principal.transaction(async (transaction) => {
		// Trava os inventários da empresa: duas gerações ao mesmo tempo não passam pelos bloqueios
		const { bloqueios, anterior } = await bloqueiosDaGeracao(d.filial, d.dataFinal, transaction, { travar: true });
		if (bloqueios.length) throw new ErroInventario('bloqueado', bloqueios.join(' '), { bloqueios });
		let dataInicial;
		if (anterior && anterior.data_final) dataInicial = somarData(anterior.data_final, { dias: 1 });
		else {
			dataInicial = d.dataInicialInformada;
			if (!dataInicial) throw new ErroInventario('invalido', 'Não há inventário anterior nesta empresa: informe a data inicial do período.', { erros: ['Informe a data inicial.'] });
			if (dataInicial > d.dataFinal) throw new ErroInventario('invalido', 'A data inicial não pode ser posterior à data final.', { erros: ['A data inicial não pode ser posterior à data final.'] });
		}

		const [id] = await principal.query(`INSERT INTO inventarios (CODIGO, FILIAL, DATA_CADASTRO, DATA_INICIAL, DATA_FINAL, SITUACAO, TIPO_CUSTO_BASE)
			VALUES (0, :filial, :data_cadastro, :data_inicial, :data_final, 'X', :tipo_custo)`, {
			replacements: { filial: d.filial, data_cadastro: d.dataCadastro, data_inicial: dataInicial, data_final: d.dataFinal, tipo_custo: d.tipoCusto },
			type: QueryTypes.INSERT,
			transaction,
		});
		const novo = Number(id) || 0;
		if (!(novo > 0)) throw new Error('O banco não devolveu o ID do inventário gravado.');

		const calculo = await custo.calcularItens({
			filial: d.filial, inicio: dataInicial, fim: d.dataFinal, tipos: d.tipos, tipoCusto: d.tipoCusto,
			multiplicador: d.multiplicador, anterior: anterior ? anterior.codigo : 0,
		}, transaction);
		if (!calculo.produtos) throw new ErroInventario('invalido', 'Não há produtos dos tipos marcados. Confira os tipos de produto.', { erros: ['Não há produtos dos tipos marcados.'] });

		for (const lote of emLotes(calculo.itens, 500)) {
			await executar(`INSERT INTO itens_inventario (FILIAL, INVENTARIO, PRODUTO, QUANTIDADE, CUSTO_MEDIO, CUSTO_DIGIT)
				VALUES ${lote.map(() => '(?, ?, ?, ?, ?, ?)').join(', ')}`,
			lote.flatMap((it) => [d.filial, novo, it.produto, it.quantidade, it.custo, it.custo]), transaction);
		}
		await executar("UPDATE inventarios SET SITUACAO = 'A', CODIGO = :id WHERE ID = :id", { id: novo }, transaction);
		return { id: novo, anterior, dataInicial, calculo };
	});
	const inv = await ler(req, resultado.id);
	return {
		...inv,
		anterior: resultado.anterior,
		geracao: {
			tipos: d.tipos, tipos_nomes: d.tipos.map((t) => TIPOS_PRODUTO[t]), multiplicador: d.multiplicador,
			produtos: resultado.calculo.produtos, movimentos: resultado.calculo.movimentos,
		},
	};
}

/** Inventário travado na transação, com a situação de agora (gravação simultânea do desktop ou de outra aba). */
async function travar(inv, transaction) {
	const [agora] = await consultar(`SELECT SITUACAO situacao, CODIGO codigo FROM inventarios WHERE ID = :id FOR UPDATE`, { id: inv.id }, transaction);
	if (!agora) throw new ErroInventario('nao_encontrado', `O inventário ${inv.codigo} foi excluído agora há pouco.`);
	return { ...inv, situacao: agora.situacao };
}

function exigirAberto(inv, acao) {
	if (inv.situacao === 'A') return;
	const motivo = inv.situacao === 'E' ? 'está encerrado' : 'ficou com erro na geração';
	throw new ErroInventario('invalido', `O inventário ${inv.codigo} ${motivo}: ${acao} só no inventário aberto.`);
}

/** Produto para o item: descrição, último custo, indexado e se a unidade de fator 1 é fracionável. */
async function produtoDoItem(produto, transaction) {
	const pub = bancoEmpresa.banco('publico');
	const [p] = await consultar(`SELECT p.CODIGO codigo, TRIM(p.DESCRICAO) descricao, p.ULT_CUSTO ult_custo, p.INDEXADO indexado,
		(SELECT u.FRACIONAVEL FROM ${pub}.unid_prod u WHERE u.PRODUTO = p.CODIGO AND ROUND(u.FATOR_VAL, 6) = 1 AND ROUND(u.FATOR_QTDE, 6) = 1
			ORDER BY u.ITEM LIMIT 1) fracionavel
		FROM ${pub}.cad_prod p WHERE p.CODIGO = :produto`, { produto }, transaction);
	return p ? { codigo: Number(p.codigo), descricao: p.descricao || '', ult_custo: n(p.ult_custo), indexado: p.indexado === 'S', fracionavel: p.fracionavel !== 'N' } : null;
}

const descreverItem = (produto, descricao) => `Produto ${produto}${descricao ? ` - ${descricao}` : ''}`;
const itemParaLog = (quantidade, custoDigit) => `quantidade ${quantidadeBr(quantidade)}; custo ${custoBr(custoDigit)}`;

/**
 * PUT /contabil_inventario/:id/itens/:produto — inclui ou altera o item, como o DigitInvent. Devolve o item e o
 * antes/depois para o log.
 */
async function gravarItem(req, id, produtoPedido, corpo) {
	const inv = await lerOuFalhar(req, id);
	exigirAberto(inv, 'os itens são alterados');
	const c = corpo || {};
	const problemas = [];
	const produtoCodigo = inteiro(produtoPedido);
	if (!(produtoCodigo > 0)) problemas.push('Informe o produto.');
	const quantidade = lerNumero(c.quantidade);
	if (!Number.isFinite(quantidade)) problemas.push('Informe a quantidade.');
	else if (quantidade <= 0) problemas.push('Informe uma quantidade maior que zero (para tirar o produto do inventário, use Remover).');
	const custoDigitado = texto(c.custo) === '' ? NaN : lerNumero(c.custo);
	if (!Number.isFinite(custoDigitado)) problemas.push('Informe o custo.');
	else if (custoDigitado < 0) problemas.push('O custo não pode ser negativo.');
	const produto = produtoCodigo > 0 ? await produtoDoItem(produtoCodigo) : null;
	if (produtoCodigo > 0 && !produto) problemas.push(`O produto ${produtoCodigo} não existe no cadastro.`);
	if (produto && !produto.fracionavel && Number.isFinite(quantidade) && quantidade > 0 && !Number.isInteger(arredondar(quantidade, 6))) {
		problemas.push(`A unidade do produto ${produtoCodigo} não é fracionável: informe a quantidade sem casas decimais.`);
	}
	if (problemas.length) throw new ErroInventario('invalido', problemas.join(' '), { erros: problemas });

	const { fator } = await indice();
	const multiplo = produto.indexado ? fator : 1;
	const qtdeGravada = arredondar(quantidade, 6);
	const custoGravado = arredondar(custoDigitado * multiplo, 6);
	const resultado = await principal.transaction(async (transaction) => {
		exigirAberto(await travar(inv, transaction), 'os itens são alterados');
		const [atual] = await consultar(`SELECT QUANTIDADE quantidade, CUSTO_DIGIT custo_digit, CUSTO_MEDIO custo_medio FROM itens_inventario
			WHERE FILIAL = :filial AND INVENTARIO = :numero AND PRODUTO = :produto FOR UPDATE`, { filial: inv.filial, numero: inv.codigo, produto: produtoCodigo }, transaction);
		if (atual) {
			await executar(`UPDATE itens_inventario SET QUANTIDADE = :quantidade, CUSTO_DIGIT = :custo
				WHERE FILIAL = :filial AND INVENTARIO = :numero AND PRODUTO = :produto`,
			{ quantidade: qtdeGravada, custo: custoGravado, filial: inv.filial, numero: inv.codigo, produto: produtoCodigo }, transaction);
			return { incluido: false, antes: atual, custoMedio: n(atual.custo_medio) };
		}
		// Inclusão: o custo médio é o último custo do produto (× índice se indexado), como o DigitInvent
		const custoMedio = arredondar(produto.ult_custo * multiplo, 6);
		await executar(`INSERT INTO itens_inventario (FILIAL, INVENTARIO, PRODUTO, QUANTIDADE, CUSTO_MEDIO, CUSTO_DIGIT)
			VALUES (:filial, :numero, :produto, :quantidade, :custo_medio, :custo)`,
		{ filial: inv.filial, numero: inv.codigo, produto: produtoCodigo, quantidade: qtdeGravada, custo_medio: custoMedio, custo: custoGravado }, transaction);
		return { incluido: true, antes: null, custoMedio };
	});
	const chave = descreverItem(produtoCodigo, produto.descricao);
	return {
		inventario: inv,
		incluido: resultado.incluido,
		item: {
			produto: produtoCodigo, descricao: produto.descricao, indexado: produto.indexado, quantidade: qtdeGravada,
			custo: produto.indexado ? arredondar(custoGravado / fator, 7) : custoGravado, custo_digit: custoGravado,
			custo_medio: resultado.custoMedio, total: Math.round(qtdeGravada * custoGravado * 100) / 100,
		},
		log: {
			rotulos: { [`produto_${produtoCodigo}`]: chave },
			antes: { [`produto_${produtoCodigo}`]: resultado.antes ? itemParaLog(resultado.antes.quantidade, resultado.antes.custo_digit) : '' },
			depois: { [`produto_${produtoCodigo}`]: itemParaLog(qtdeGravada, custoGravado) },
		},
	};
}

/** DELETE /contabil_inventario/:id/itens/:produtos — remove os itens (produtos separados por vírgula). */
async function removerItens(req, id, produtosPedidos) {
	const inv = await lerOuFalhar(req, id);
	exigirAberto(inv, 'os itens são removidos');
	const produtos = [...new Set(String(produtosPedidos || '').split(',').map(inteiro).filter((p) => p > 0))].slice(0, 5000);
	if (!produtos.length) throw new ErroInventario('invalido', 'Informe os produtos a remover.');
	const pub = bancoEmpresa.banco('publico');
	const removidos = await principal.transaction(async (transaction) => {
		exigirAberto(await travar(inv, transaction), 'os itens são removidos');
		const lista = await consultar(`SELECT it.PRODUTO produto, TRIM(p.DESCRICAO) descricao, it.QUANTIDADE quantidade, it.CUSTO_DIGIT custo_digit
			FROM itens_inventario it ${PRODUTO_PUB(pub)}
			WHERE it.FILIAL = :filial AND it.INVENTARIO = :numero AND it.PRODUTO IN (:produtos)`, { filial: inv.filial, numero: inv.codigo, produtos }, transaction);
		if (!lista.length) throw new ErroInventario('nao_encontrado', `Nenhum dos produtos informados está no inventário ${inv.codigo}.`);
		await executar('DELETE FROM itens_inventario WHERE FILIAL = :filial AND INVENTARIO = :numero AND PRODUTO IN (:produtos)',
			{ filial: inv.filial, numero: inv.codigo, produtos: lista.map((l) => Number(l.produto)) }, transaction);
		return lista;
	});
	const log = { rotulos: {}, antes: {}, depois: {} };
	for (const r of removidos) {
		const chave = `produto_${r.produto}`;
		log.rotulos[chave] = descreverItem(r.produto, r.descricao);
		log.antes[chave] = itemParaLog(r.quantidade, r.custo_digit);
		log.depois[chave] = 'removido';
	}
	return { inventario: inv, removidos: removidos.map((r) => Number(r.produto)), log };
}

/** Outro inventário com o mesmo número (inventários antigos repetem o código em cada empresa; o X usa o ID). */
async function numeroCompartilhado(inv, transaction) {
	const [r] = await consultar(`SELECT ID id, FILIAL filial FROM inventarios WHERE ID <> :id AND CODIGO = :numero LIMIT 1`,
		{ id: inv.id, numero: inv.codigo }, transaction);
	return r ? { id: Number(r.id), filial: Number(r.filial) } : null;
}

/**
 * DELETE /contabil_inventario/:ids — exclui os inventários, tudo ou nada: se algum não existir (ou for de empresa não
 * liberada) ou estiver encerrado, nenhum é excluído. Apaga os itens, as diferenças do K280 e o inventário pelo ID.
 */
async function excluir(req, idsPedidos) {
	const ids = [...new Set(String(idsPedidos || '').split(',').map(inteiro).filter((c) => c > 0))];
	if (!ids.length) throw new ErroInventario('invalido', 'Informe os inventários a excluir.');
	if (ids.length > MAX_EXCLUSAO) throw new ErroInventario('invalido', `Exclua até ${MAX_EXCLUSAO} inventários por vez.`);

	const registros = [];
	for (const id of ids) {
		const r = await lerSimples(req, id);
		if (r) registros.push(r);
	}
	const encontrados = new Set(registros.map((r) => r.id));
	const faltando = ids.filter((c) => !encontrados.has(c));
	if (faltando.length) throw new ErroInventario('nao_encontrado', `Inventário(s) não encontrado(s) (ID ${faltando.join(', ')}). Nada foi excluído.`);

	const bloqueados = registros.filter((r) => r.situacao === 'E')
		.map((r) => ({ id: r.id, codigo: r.codigo, nome: `Inventário ${r.codigo} (empresa ${r.filial}, data final ${dataBr(r.data_final)})`, usos: ['encerrado'] }));
	if (bloqueados.length) {
		throw new ErroInventario('em_uso', `Nenhum inventário foi excluído. Encerrados não podem ser excluídos: ${bloqueados.map((b) => b.nome).join('; ')}. Desmarque esses (ou reabra-os) e exclua os demais.`, { bloqueados });
	}

	await principal.transaction(async (transaction) => {
		for (const inv of registros) {
			const agora = await travar(inv, transaction);
			if (agora.situacao === 'E') throw new ErroInventario('em_uso', `Nenhum inventário foi excluído: o inventário ${inv.codigo} foi encerrado agora há pouco.`);
			await executar('DELETE FROM itens_inventario WHERE FILIAL = :filial AND INVENTARIO = :numero', { filial: inv.filial, numero: inv.codigo }, transaction);
			// Diferenças do K280 só quando o número não é de outro inventário (mvto_produtos não tem a empresa)
			if (!(await numeroCompartilhado(inv, transaction))) {
				await movimento.apagarDiferencasInventario({ inventario: inv.codigo }, { transaction, req });
			}
			await executar('DELETE FROM inventarios WHERE ID = :id', { id: inv.id }, transaction);
		}
	});
	return registros;
}

/** Muda a situação do inventário (encerrar e reabrir), conferindo de novo na transação. */
async function mudarSituacao(inv, nova, conferir) {
	await principal.transaction(async (transaction) => {
		const agora = await travar(inv, transaction);
		await conferir(agora, transaction);
		await executar('UPDATE inventarios SET SITUACAO = :nova WHERE ID = :id', { nova, id: inv.id }, transaction);
	});
}

/** POST /contabil_inventario/:id/encerrar — só aberto e sem item negativo. Devolve { antes, depois }. */
async function encerrar(req, id) {
	const antes = await lerOuFalhar(req, id);
	const conferir = async (inv, transaction) => {
		if (inv.situacao !== 'A') throw new ErroInventario('invalido', `O inventário ${inv.codigo} não está aberto.`);
		const [{ negativos }] = await consultar('SELECT COUNT(*) negativos FROM itens_inventario WHERE FILIAL = :filial AND INVENTARIO = :numero AND QUANTIDADE < 0',
			{ filial: inv.filial, numero: inv.codigo }, transaction);
		if (Number(negativos) > 0) {
			throw new ErroInventario('em_uso', `Não é possível encerrar o inventário ${inv.codigo}: ${Number(negativos)} item(ns) com quantidade menor que zero. Corrija as quantidades ou use Mais ações > "Zerar quantidades negativas".`, { negativos: Number(negativos) });
		}
	};
	await conferir(antes);
	await mudarSituacao(antes, 'E', conferir);
	return { antes, depois: await ler(req, antes.id) };
}

/** POST /contabil_inventario/:id/reabrir — só encerrado e sem outro inventário aberto na empresa. Devolve { antes, depois }. */
async function reabrir(req, id) {
	const antes = await lerOuFalhar(req, id);
	const conferir = async (inv, transaction) => {
		if (inv.situacao === 'A') throw new ErroInventario('invalido', `O inventário ${inv.codigo} não está encerrado.`);
		if (inv.situacao === 'X') throw new ErroInventario('invalido', `O inventário ${inv.codigo} ficou com erro na geração e não pode ser reaberto: exclua-o e gere de novo.`);
		const [outro] = await consultar(`SELECT CODIGO codigo FROM inventarios WHERE FILIAL = :filial AND SITUACAO = 'A' AND ID <> :id LIMIT 1`,
			{ filial: inv.filial, id: inv.id }, transaction);
		if (outro) throw new ErroInventario('em_uso', `O inventário código ${outro.codigo}, desta empresa, está aberto. Encerre-o antes de reabrir este.`);
	};
	await conferir(antes);
	await mudarSituacao(antes, 'A', conferir);
	return { antes, depois: await ler(req, antes.id) };
}

/**
 * POST /contabil_inventario/:id/corrigir_custos — custo médio e custo digitado de todos os itens = último custo do
 * produto (× índice se indexado), 5 casas, como o desktop. Itens de produto que não existe mais ficam como estão.
 */
async function corrigirCustos(req, id) {
	const inv = await lerOuFalhar(req, id);
	exigirAberto(inv, 'os custos são corrigidos');
	const pub = bancoEmpresa.banco('publico');
	const { fator } = await indice();
	const itensCorrigidos = await principal.transaction(async (transaction) => {
		exigirAberto(await travar(inv, transaction), 'os custos são corrigidos');
		const [{ qtd }] = await consultar(`SELECT COUNT(*) qtd FROM itens_inventario it JOIN ${pub}.cad_prod p ON p.CODIGO = it.PRODUTO
			WHERE it.FILIAL = :filial AND it.INVENTARIO = :numero`, { filial: inv.filial, numero: inv.codigo }, transaction);
		await executar(`UPDATE itens_inventario it JOIN ${pub}.cad_prod p ON p.CODIGO = it.PRODUTO
			SET it.CUSTO_MEDIO = ROUND(IF(p.INDEXADO = 'S', p.ULT_CUSTO * :indice, p.ULT_CUSTO), 5),
				it.CUSTO_DIGIT = ROUND(IF(p.INDEXADO = 'S', p.ULT_CUSTO * :indice, p.ULT_CUSTO), 5)
			WHERE it.FILIAL = :filial AND it.INVENTARIO = :numero`, { indice: fator, filial: inv.filial, numero: inv.codigo }, transaction);
		return Number(qtd) || 0;
	});
	return { inventario: inv, itens: itensCorrigidos, depois: await ler(req, inv.id) };
}

/** POST /contabil_inventario/:id/zerar_negativos — quantidade 0 nos itens negativos. Devolve os itens zerados (para o log). */
async function zerarNegativos(req, id) {
	const inv = await lerOuFalhar(req, id);
	exigirAberto(inv, 'as quantidades negativas são zeradas');
	const pub = bancoEmpresa.banco('publico');
	const zerados = await principal.transaction(async (transaction) => {
		exigirAberto(await travar(inv, transaction), 'as quantidades negativas são zeradas');
		const lista = await consultar(`SELECT it.PRODUTO produto, TRIM(p.DESCRICAO) descricao, it.QUANTIDADE quantidade
			FROM itens_inventario it ${PRODUTO_PUB(pub)}
			WHERE it.FILIAL = :filial AND it.INVENTARIO = :numero AND it.QUANTIDADE < 0 ORDER BY it.PRODUTO FOR UPDATE`,
		{ filial: inv.filial, numero: inv.codigo }, transaction);
		if (lista.length) {
			await executar('UPDATE itens_inventario SET QUANTIDADE = 0 WHERE FILIAL = :filial AND INVENTARIO = :numero AND QUANTIDADE < 0',
				{ filial: inv.filial, numero: inv.codigo }, transaction);
		}
		return lista;
	});
	const log = { rotulos: {}, antes: {}, depois: {} };
	for (const z of zerados.slice(0, 300)) {
		const chave = `produto_${z.produto}`;
		log.rotulos[chave] = descreverItem(z.produto, z.descricao);
		log.antes[chave] = `quantidade ${quantidadeBr(z.quantidade)}`;
		log.depois[chave] = 'quantidade 0';
	}
	return { inventario: inv, itens: zerados.length, log };
}

/**
 * POST /contabil_inventario/:id/diferencas_k280 — grava as diferenças de quantidade em relação ao inventário anterior
 * da empresa (movimentos TIPO I, pela rotina única de estoque), como Inventarios.pas corrigido: só produtos de
 * matéria-prima, acabado e revenda com unidade padrão de entrada; data do movimento = data final do anterior.
 * Antes, apaga todos os movimentos TIPO I do inventário, inclusive os lançados à mão em Correção inventário SPED do
 * desktop (mesma CHAVE_MVTO): devolve quantos eram em `apagadas` (o GET /:id traz a contagem em diferencas_k280,
 * para a tela avisar antes, como o desktop desde o commit 5f4dabbc5).
 */
async function diferencasK280(req, id) {
	const inv = await lerOuFalhar(req, id);
	if (inv.situacao !== 'E') throw new ErroInventario('invalido', `O inventário ${inv.codigo} precisa estar encerrado para gerar as diferenças do bloco K280.`);
	const anterior = await anteriorDe(inv);
	if (!anterior) {
		throw new ErroInventario('invalido', 'Não há inventário anterior a este nesta empresa: as diferenças do bloco K280 são calculadas em relação ao inventário anterior.');
	}
	const compartilhado = await numeroCompartilhado(inv);
	if (compartilhado) {
		throw new ErroInventario('em_uso', `O número ${inv.codigo} também é de um inventário da empresa ${compartilhado.filial} (inventários antigos repetem o código em cada empresa): as diferenças do bloco K280 de um apagariam as do outro. Gere as diferenças pelo SAX desktop ou fale com o suporte.`);
	}
	const pub = bancoEmpresa.banco('publico');
	const antesK280 = (await totais(inv)).diferencas_k280;
	const gravadas = await principal.transaction(async (transaction) => {
		const agora = await travar(inv, transaction);
		if (agora.situacao !== 'E') throw new ErroInventario('invalido', `O inventário ${inv.codigo} foi reaberto agora há pouco: encerre-o antes de gerar as diferenças.`);
		// Itens deste inventário com a unidade padrão de entrada (a primeira, para não repetir o produto)
		const atuais = await consultar(`SELECT a.PRODUTO produto, a.QUANTIDADE quantidade, u.ITEM item_unid, u.SIGLA sigla, u.FATOR_VAL fator_val, u.FATOR_QTDE fator_qtde
			FROM itens_inventario a
			JOIN ${pub}.cad_prod b ON b.CODIGO = a.PRODUTO
			JOIN ${pub}.unid_prod u ON u.PRODUTO = a.PRODUTO AND u.PADR_ENT = 'S'
				AND u.ITEM = (SELECT MIN(u2.ITEM) FROM ${pub}.unid_prod u2 WHERE u2.PRODUTO = a.PRODUTO AND u2.PADR_ENT = 'S')
			WHERE a.FILIAL = :filial AND a.INVENTARIO = :numero AND b.TIPO IN (:tipos) ORDER BY a.PRODUTO`,
		{ filial: inv.filial, numero: inv.codigo, tipos: TIPOS_K280 }, transaction);
		const anteriores = new Map();
		for (const lote of emLotes(atuais.map((a) => Number(a.produto)), 1000)) {
			const linhas = await consultar(`SELECT PRODUTO produto, QUANTIDADE quantidade FROM itens_inventario
				WHERE FILIAL = :filial AND INVENTARIO = :anterior AND PRODUTO IN (:produtos)`, { filial: inv.filial, anterior: anterior.codigo, produtos: lote }, transaction);
			linhas.forEach((l) => anteriores.set(Number(l.produto), n(l.quantidade)));
		}
		const linhas = atuais.map((a) => ({
			produto: Number(a.produto),
			diferenca: arredondar(n(a.quantidade) - (anteriores.get(Number(a.produto)) || 0), 7),
			unidade: a.sigla || '',
			itemUnid: Number(a.item_unid) || 0,
			fatorVal: n(a.fator_val),
			fatorQtde: n(a.fator_qtde),
		})).filter((l) => l.diferenca !== 0);
		return movimento.gravarDiferencasInventario({ inventario: inv.codigo, data: anterior.data_final, linhas }, { transaction, req });
	});
	return { inventario: inv, gravadas, anterior, antes: antesK280, apagadas: antesK280 };
}

/** GET /contabil_inventario/:id/livro — inventário, empresa e todos os itens para o livro de inventário (RelInventario). */
async function livro(req, id, q = {}) {
	const inv = await lerOuFalhar(req, id);
	const pub = bancoEmpresa.banco('publico');
	const where = ['it.FILIAL = :filial', 'it.INVENTARIO = :numero'];
	if (q.estoque === 'negativo') where.push('it.QUANTIDADE < 0');
	else if (q.estoque === 'positivo') where.push('it.QUANTIDADE > 0');
	const porCodigo = q.ordem === 'codigo';
	const ordem = `${String(q.separar_grupo).toUpperCase() === 'S' ? 'p.GRUPO, p.SUBGRUPO, ' : ''}${porCodigo ? 'it.PRODUTO' : 'p.DESCRICAO, it.PRODUTO'}`;
	const linhas = await consultar(`SELECT it.PRODUTO produto, TRIM(p.DESCRICAO) descricao, TRIM(cf.NCM) ncm, p.ORIGEM origem, ${unidadeFator1(pub, 'SIGLA')} unidade,
		p.GRUPO grupo, TRIM(g.NOME) grupo_nome, p.SUBGRUPO subgrupo, TRIM(s.DESCRICAO) subgrupo_nome,
		it.QUANTIDADE quantidade, it.CUSTO_DIGIT custo
		FROM itens_inventario it ${PRODUTO_PUB(pub)}
		LEFT JOIN ${pub}.cad_pgru g ON g.CODIGO = p.GRUPO
		LEFT JOIN ${pub}.subgrupos s ON s.COD_GRUPO = p.GRUPO AND s.CODIGO = p.SUBGRUPO
		LEFT JOIN ${pub}.class_fiscal cf ON cf.CODIGO = p.CLASS_FISCAL
		WHERE ${where.join(' AND ')} ORDER BY ${ordem}`, { filial: inv.filial, numero: inv.codigo });
	const [e] = await consultar(`SELECT FILIAL filial, TRIM(RAZAO_SOCIAL) razao_social, ${SQL.EMPRESA} nome, TRIM(CNPJ) cnpj, TRIM(INSCRICAO) ie,
		TRIM(ENDERECO) endereco, TRIM(NUMERO) numero, TRIM(COMPLEMENTO) complemento, TRIM(BAIRRO) bairro, TRIM(CEP) cep,
		TRIM(CIDADE) cidade, TRIM(ESTADO) uf, DECIMAL_PROD_QTDE qtde, DECIMAL_PROD_UNIT unit FROM empresas e WHERE FILIAL = :filial`, { filial: inv.filial });
	const empresa = e ? {
		filial: Number(e.filial), razao_social: e.razao_social || '', nome: e.nome ? String(e.nome).trim() : '', cnpj: e.cnpj || '', ie: e.ie || '',
		endereco: e.endereco || '', numero: e.numero || '', complemento: e.complemento || '', bairro: e.bairro || '', cep: e.cep || '',
		cidade: e.cidade || '', uf: e.uf || '',
		// Quantidade e custo do livro com as casas da empresa, como o RelInventario do desktop (FormatoDec)
		casas_qtde: casas(e.qtde, 2), casas_unit: casas(e.unit, 2),
		endereco_completo: [[e.endereco, e.numero].filter(Boolean).join(', '), e.complemento, e.bairro].filter(Boolean).join(' - '),
		cidade_uf: [e.cidade, e.uf].filter(Boolean).join('/'),
	} : null;
	const itensLivro = linhas.map((l) => ({
		produto: Number(l.produto), descricao: l.descricao || '', ncm: l.ncm || '', origem: origemProduto(l.origem), unidade: l.unidade || '',
		grupo: Number(l.grupo) || 0, grupo_nome: l.grupo_nome || '', subgrupo: Number(l.subgrupo) || 0, subgrupo_nome: l.subgrupo_nome || '',
		quantidade: n(l.quantidade), custo: n(l.custo), total: Math.round(n(l.quantidade) * n(l.custo) * 100) / 100,
	}));
	return {
		inventario: inv,
		empresa,
		itens: itensLivro,
		total: Math.round(itensLivro.reduce((s, i) => s + n(i.quantidade) * n(i.custo), 0) * 100) / 100,
	};
}

const descrever = (r) => `Inventário ${r.codigo} - empresa ${r.filial}${r.data_final ? ` - data final ${dataBr(r.data_final)}` : ''}`;

/** Cabeçalho para o log: nomes dos campos como a tela mostra. */
function paraLog(r, extras = {}) {
	return {
		numero: r.codigo,
		empresa: `${r.filial}${r.empresa ? ` - ${r.empresa}` : ''}`,
		data_inicial: dataBr(r.data_inicial),
		data_final: dataBr(r.data_final),
		custo_base: r.tipo_custo_nome,
		situacao: r.situacao_nome,
		itens: r.itens,
		valor_total: dinheiro(r.valor_total),
		...extras,
	};
}

module.exports = {
	ErroInventario, TIPOS_PADRAO, TIPOS_K280, lerNumero, lerData, somarData, indice, condicaoTexto, condicaoListagem, ordenacao, listar,
	lerSimples, lerOuFalhar, ler, totais, resumo, itens, ordenacaoItens, condicaoBuscaItens, opcoes, bloqueiosDaGeracao, preparar, validarGeracao, gerar,
	gravarItem, removerItens, excluir, encerrar, reabrir, corrigirCustos, zerarNegativos, diferencasK280, livro, descrever, paraLog,
	anteriorDe, numeroCompartilhado, dataBr, dinheiro,
};
