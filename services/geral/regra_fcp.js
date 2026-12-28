const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const { ErroBaixa } = require('../financeiro/baixa/banco');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/geral/regra_fcp_filtros');
const t = require('./regra_fcp_tabelas');

/*
 * Tributações > Regras de FCP (Fundo de Combate à Pobreza; SAX desktop: VENDAS/RegrasFCP.pas e CadRegraFCP.pas):
 * regras do cadastro, sem HTTP.
 *   - condições do destinatário e da transação ("*" = indiferente) e aplicação nos produtos: geral (prioridade 3),
 *     condicional por grupo, subgrupo, marca, classificação fiscal e tipos de produto (prioridade 2) ou específica por
 *     lista de classificações fiscais, grupos ou produtos (prioridade 1); alíquota, base de cálculo e "somar no total da nota";
 *   - como no desktop: fora da aplicação condicional, grupo/subgrupo/marca/classificação ficam 0 e os tipos "NNNNNNNNNN";
 *     fora da específica, o tipo de aplicação é "P" e não há itens;
 *   - não pode haver duas regras com as mesmas condições disputando o mesmo produto (o desktop procurava, mas gravava
 *     mesmo assim): na específica, só há conflito com itens em comum; na condicional, com algum tipo de produto em comum;
 *   - regra e itens são gravados juntos (transação); a data da regra é a da última alteração;
 *   - regra gravada em vendas, espelhos de nota ou orçamentos não é excluída (o desktop excluía sem conferir).
 * As regras quebradas viram ErroRegraFcp com o tipo do problema.
 */

const TAMANHO_DESCRICAO = 100;
const ALIQUOTA_MAXIMA = 99.99; // DECIMAL(5,2)
const MAX_ITENS = 2000;
const SEM_TIPOS = 'N'.repeat(t.TIPOS_PRODUTO.length);

const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409, sem_tabela: 409 };

/** Regra não atendida (com o status da resposta). tipo: 'invalido' | 'nao_encontrado' | 'em_uso' | 'sem_tabela'. */
class ErroRegraFcp extends ErroBaixa {
	constructor(tipo, mensagem, detalhes = {}) {
		super(STATUS_DO_ERRO[tipo] || 422, mensagem, detalhes);
		this.tipo = tipo;
	}
}

const SEM_TABELA = 'O banco desta empresa não tem o cadastro de regras de FCP. Atualize o banco pelo MaestriaTech desktop e tente de novo.';
const TABELA_AUSENTE = ['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR', 'ER_BAD_DB_ERROR'];
const PRINCIPAL = () => bancoEmpresa.banco('principal');
const PUBLICO = () => bancoEmpresa.banco('publico');

/* Onde a regra fica gravada (código da regra no movimento). Tabela ou coluna que o cliente não tem é ignorada. */
const USOS = () => [
	{ nome: 'produto(s) em vendas/faturamentos', sql: `SELECT REGRA_FCP codigo, COUNT(*) qtd FROM ${PRINCIPAL()}.mvto_produtos WHERE REGRA_FCP IN (:codigos) GROUP BY REGRA_FCP` },
	{ nome: 'produto(s) em espelhos de nota', sql: `SELECT REGRA_FCP codigo, COUNT(*) qtd FROM ${PRINCIPAL()}.mvto_produtos_espelho WHERE REGRA_FCP IN (:codigos) GROUP BY REGRA_FCP` },
	{ nome: 'produto(s) em orçamentos', sql: `SELECT REGRA_FCP codigo, COUNT(*) qtd FROM ${PRINCIPAL()}.pro_orca WHERE REGRA_FCP IN (:codigos) GROUP BY REGRA_FCP` },
];

// Ordem do desktop: específica, condicional, geral; depois produtos, classificações, grupos e as condições mais restritas
const ORDEM_PADRAO = `(CASE r.APLIC_PROD WHEN 'E' THEN 1 WHEN 'C' THEN 2 ELSE 3 END), (CASE r.SUBAPLIC_PROD WHEN 'P' THEN 1 WHEN 'C' THEN 2 ELSE 3 END),
	r.TIPO_TRANS DESC, r.UF_DEST DESC, r.GRUPO DESC, r.SUBGRUPO DESC, r.MARCA DESC, r.CLASS_FISCAL DESC, r.DESCRICAO, r.CODIGO`;
const ORDENACOES = { codigo: 'r.CODIGO', descricao: 'r.DESCRICAO', aliquota: 'r.ALIQUOTA' };

const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const codificar = (codigo) => helper.verificarCodificarPk(Number(codigo));
const consultar = (sql, replacements, opcoes = {}) => publico.query(sql, { replacements, type: QueryTypes.SELECT, ...opcoes });
/** Consulta dentro da transação `tr` (a da simulação vem de outra conexão: as tabelas vão com o nome do banco). */
const consultarTr = (tr, sql, replacements) => consultar(sql, replacements, { transaction: tr || undefined });
const codigoDoErro = (erro) => erro && ((erro.original && erro.original.code) || (erro.parent && erro.parent.code) || erro.code);
const texto = (valor) => String(valor ?? '').trim();
const numero = (valor) => Number(String(valor ?? '').trim().replace(',', '.'));

/** Confere uma vez por empresa se o banco tem o cadastro (desktop antigo não tem regras_fcp). */
const estruturaCache = bancoEmpresa.porEmpresa(() => ({}));
async function estrutura() {
	const cache = estruturaCache();
	if (cache.tabela === undefined) {
		cache.tabela = (await consultar("SHOW TABLES LIKE 'regras_fcp'")).length > 0
			&& (await consultar("SHOW TABLES LIKE 'itens_regra_fcp'")).length > 0;
	}
	if (!cache.tabela) throw new ErroRegraFcp('sem_tabela', SEM_TABELA);
}

/** Código do domínio ou o padrão; registra o problema quando o valor veio e não existe. */
function dominio(corpo, campo, mapa, padrao, rotulo, problemas) {
	const valor = texto(corpo[campo]).toUpperCase();
	if (valor === '') return padrao;
	const valido = Array.isArray(mapa) ? mapa.includes(valor) : Object.prototype.hasOwnProperty.call(mapa, valor);
	if (!valido) problemas.push(`${rotulo} inválido(a): "${valor}".`);
	return valor;
}

/** Código (codificado pela tela) de um cadastro opcional da aplicação condicional; vazio ou 0 = todos. */
function codigoOpcional(valor, rotulo, problemas) {
	if (texto(valor) === '' || texto(valor) === '0') return 0;
	const codigo = codigoReal(texto(valor));
	if (!Number.isInteger(codigo) || codigo <= 0) problemas.push(`${rotulo} inválido(a): "${texto(valor)}".`);
	return codigo > 0 ? codigo : 0;
}

/** Tipos de produto: lista de posições (0 a 9) ou texto "SNSN..." -> "SNSNSNSNSN". */
function lerTiposProduto(valor) {
	if (typeof valor === 'string' && /^[SN]{10}$/i.test(valor)) return valor.toUpperCase();
	const marcados = new Set((Array.isArray(valor) ? valor : []).map(Number));
	return t.TIPOS_PRODUTO.map((_, i) => (marcados.has(i) ? 'S' : 'N')).join('');
}

/** Itens da aplicação específica: chegam com o código da tela (codificado). */
function lerItens(lista, tipo, problemas) {
	const codigos = [];
	for (const item of Array.isArray(lista) ? lista : []) {
		const bruto = item && typeof item === 'object' ? item.codigo : item;
		const codigo = codigoReal(texto(bruto));
		if (!Number.isInteger(codigo) || codigo <= 0) problemas.push(`Item inválido na lista de ${t.TIPOS_ITEM[tipo].toLowerCase()}: "${texto(bruto)}".`);
		else if (!codigos.includes(codigo)) codigos.push(codigo);
	}
	return codigos;
}

/** Lê e limpa o que veio da tela; devolve os dados e os problemas que não dependem do banco. */
function lerDados(corpo) {
	const problemas = [];
	const d = (campo, mapa, padrao, rotulo) => dominio(corpo, campo, mapa, padrao, rotulo, problemas);
	const dados = {
		descricao: texto(corpo.descricao),
		tipo_trans: d('tipo_trans', t.TRANSACOES, '*', 'Tipo de transação'),
		uf_dest: d('uf_dest', t.UFS, '*', 'UF do destinatário'),
		contribuinte: d('contribuinte', t.SIM_NAO, '*', 'Contribuinte'),
		consumidor_final: d('consumidor_final', t.SIM_NAO, '*', 'Consumidor final'),
		atividade_empresa: d('atividade_empresa', t.ATIVIDADES, '*', 'Tipo de empresa'),
		aplic_prod: d('aplic_prod', t.APLICACOES, 'G', 'Aplicação nos produtos'),
		subaplic_prod: 'P',
		grupo: 0,
		subgrupo: 0,
		marca: 0,
		class_fiscal: 0,
		tipo_prod: SEM_TIPOS,
		aliquota: 0,
		base_aliquota: d('base_aliquota', t.BASES, 'BASE_ICMS', 'Base da alíquota'),
		somar_total_nota: d('somar_total_nota', ['S', 'N'], 'N', 'Somar no total da nota'),
		itens: [],
	};

	if (!dados.descricao) problemas.push('Informe a descrição.');
	else if (dados.descricao.length > TAMANHO_DESCRICAO) problemas.push(`A descrição deve ter até ${TAMANHO_DESCRICAO} caracteres.`);

	if (dados.aplic_prod === 'C') {
		dados.grupo = codigoOpcional(corpo.grupo, 'Grupo', problemas);
		const subgrupo = texto(corpo.subgrupo) === '' ? 0 : Number(texto(corpo.subgrupo));
		if (!Number.isInteger(subgrupo) || subgrupo < 0) problemas.push(`Subgrupo inválido: "${texto(corpo.subgrupo)}".`);
		dados.subgrupo = dados.grupo && subgrupo > 0 ? subgrupo : 0;
		if (subgrupo > 0 && !dados.grupo) problemas.push('Para escolher o subgrupo, escolha antes o grupo.');
		dados.marca = codigoOpcional(corpo.marca, 'Marca', problemas);
		dados.class_fiscal = codigoOpcional(corpo.class_fiscal, 'Classificação fiscal', problemas);
		dados.tipo_prod = lerTiposProduto(corpo.tipo_prod);
		if (!dados.tipo_prod.includes('S')) problemas.push('Aplicação condicional: marque ao menos um tipo de produto.');
	}
	if (dados.aplic_prod === 'E') {
		dados.subaplic_prod = d('subaplic_prod', t.TIPOS_ITEM, 'C', 'Tipo de aplicação nos produtos');
		if (t.TIPOS_ITEM[dados.subaplic_prod]) {
			dados.itens = lerItens(corpo.itens, dados.subaplic_prod, problemas);
			if (!dados.itens.length) problemas.push(`Aplicação específica: inclua ao menos um item na lista de ${t.TIPOS_ITEM[dados.subaplic_prod].toLowerCase()}.`);
			if (dados.itens.length > MAX_ITENS) problemas.push(`A lista de itens deve ter até ${MAX_ITENS} itens.`);
		}
	}

	const aliquota = texto(corpo.aliquota) === '' ? 0 : numero(corpo.aliquota);
	if (!Number.isFinite(aliquota) || aliquota < 0 || aliquota > ALIQUOTA_MAXIMA) problemas.push(`A alíquota do FCP deve ficar entre 0 e ${String(ALIQUOTA_MAXIMA).replace('.', ',')}%.`);
	else dados.aliquota = Math.round(aliquota * 100) / 100;

	return { dados, problemas };
}

const SQL_EXISTE = () => ({
	C: `SELECT CODIGO codigo FROM ${PUBLICO()}.class_fiscal WHERE CODIGO IN (:codigos)`,
	G: `SELECT CODIGO codigo FROM ${PUBLICO()}.cad_pgru WHERE CODIGO IN (:codigos)`,
	P: `SELECT CODIGO codigo FROM ${PUBLICO()}.cad_prod WHERE CODIGO IN (:codigos)`,
});

/** Itens que não existem no cadastro (classificação fiscal, grupo ou produto). */
async function itensInexistentes(tipo, codigos, tr) {
	if (!codigos.length) return [];
	const achados = new Set((await consultarTr(tr, SQL_EXISTE()[tipo], { codigos })).map((l) => Number(l.codigo)));
	return codigos.filter((c) => !achados.has(c));
}

/** Cadastros da aplicação condicional que não existem (grupo, subgrupo do grupo, marca, classificação fiscal). */
async function condicoesInexistentes(dados, tr) {
	const problemas = [];
	const confere = async (codigo, sql, valores, mensagem) => {
		if (codigo && !(await consultarTr(tr, sql, valores)).length) problemas.push(mensagem);
	};
	await confere(dados.grupo, `SELECT CODIGO FROM ${PUBLICO()}.cad_pgru WHERE CODIGO = :grupo`, dados, `Grupo ${codificar(dados.grupo)} não encontrado.`);
	await confere(dados.subgrupo, `SELECT CODIGO FROM ${PUBLICO()}.subgrupos WHERE COD_GRUPO = :grupo AND CODIGO = :subgrupo`, dados, `Subgrupo ${dados.subgrupo} não encontrado no grupo escolhido.`);
	await confere(dados.marca, `SELECT CODIGO FROM ${PUBLICO()}.cad_pmar WHERE CODIGO = :marca`, dados, `Marca ${codificar(dados.marca)} não encontrada.`);
	await confere(dados.class_fiscal, `SELECT CODIGO FROM ${PUBLICO()}.class_fiscal WHERE CODIGO = :class_fiscal`, dados, `Classificação fiscal ${codificar(dados.class_fiscal)} não encontrada.`);
	return problemas;
}

const temTipoEmComum = (a, b) => [...String(a || '')].some((c, i) => c === 'S' && String(b || '')[i] === 'S');

/*
 * Regras com as mesmas condições que disputam o mesmo produto. Específica: só com itens em comum;
 * condicional: só com algum tipo de produto em comum. Devolve [{ codigo, descricao, comuns }].
 */
async function conflitos(dados, codigoAtual, tr) {
	const where = t.CONDICOES.map((c) => `${c.toUpperCase()} = :${c}`);
	const candidatas = await consultarTr(tr, `SELECT CODIGO codigo, DESCRICAO descricao, TIPO_PROD tipo_prod FROM ${PUBLICO()}.regras_fcp WHERE ${where.join(' AND ')} AND CODIGO <> :codigo`,
		{ ...dados, codigo: codigoAtual || 0 });
	let lista = candidatas;
	if (lista.length && dados.aplic_prod === 'C') lista = lista.filter((c) => temTipoEmComum(c.tipo_prod, dados.tipo_prod));
	let comuns = null;
	if (lista.length && dados.aplic_prod === 'E') {
		comuns = await consultarTr(tr, `SELECT REGRA regra, COD_ITEM item FROM ${PUBLICO()}.itens_regra_fcp WHERE REGRA IN (:codigos) AND TIPO = 'P' AND COD_ITEM IN (:itens)`,
			{ codigos: lista.map((c) => c.codigo), itens: dados.itens });
		lista = lista.filter((c) => comuns.some((l) => l.regra === c.codigo));
	}
	return lista.map((c) => ({
		codigo: codificar(c.codigo),
		descricao: c.descricao,
		comuns: comuns ? [`${comuns.filter((l) => l.regra === c.codigo).length} item(ns) em comum`] : [],
	}));
}

/** Valida tudo e devolve os dados para gravar, ou lança ErroRegraFcp('invalido') com a lista completa. */
async function validar(corpo, codigoAtual = null, tr = null) {
	await estrutura();
	const { dados, problemas } = lerDados(corpo || {});
	if (!problemas.length) {
		const faltando = await itensInexistentes(dados.subaplic_prod, dados.itens, tr);
		if (faltando.length) problemas.push(`${t.TIPOS_ITEM[dados.subaplic_prod]} não encontrado(s): ${faltando.map(codificar).join(', ')}.`);
		problemas.push(...await condicoesInexistentes(dados, tr));
	}
	if (!problemas.length) {
		const repetidas = await conflitos(dados, codigoAtual, tr);
		if (repetidas.length) {
			const lista = repetidas.map((r) => `${r.descricao} (cód. ${r.codigo}${r.comuns.length ? `; ${r.comuns.join('; ')}` : ''})`).join(' | ');
			problemas.push(`Já existe regra com as mesmas condições para os mesmos produtos: ${lista}.`);
		}
	}
	if (problemas.length) throw new ErroRegraFcp('invalido', problemas.join(' '), { erros: problemas });
	return dados;
}

/** Regra completa no formato da tela e do log (código codificado, nomes das condições e itens). */
async function ler(codigo, tr = null) {
	await estrutura();
	const [r] = await consultarTr(tr, `SELECT r.CODIGO codigo, r.DESCRICAO descricao, r.TIPO_TRANS tipo_trans, r.UF_DEST uf_dest, r.CONTRIBUINTE contribuinte,
		IF(r.CONSUMIDOR_FINAL IN ('N', 'S'), r.CONSUMIDOR_FINAL, '*') consumidor_final, r.ATIVIDADE_EMPRESA atividade_empresa,
		r.APLIC_PROD aplic_prod, r.SUBAPLIC_PROD subaplic_prod, r.GRUPO grupo, r.SUBGRUPO subgrupo, r.MARCA marca, r.CLASS_FISCAL class_fiscal,
		r.TIPO_PROD tipo_prod, CAST(r.ALIQUOTA AS CHAR) aliquota, IFNULL(r.BASE_ALIQUOTA, 'BASE_ICMS') base_aliquota, r.SOMAR_TOTAL_NOTA somar_total_nota,
		IF(r.DATA_REGRA > '1900-01-01', DATE_FORMAT(r.DATA_REGRA, '%Y-%m-%d %H:%i'), '') data_regra,
		g.NOME grupo_nome, s.DESCRICAO subgrupo_nome, m.DESCRICAO marca_nome, CONCAT(TRIM(c.NCM), ' - ', TRIM(c.DESCRICAO)) class_fiscal_nome
		FROM ${PUBLICO()}.regras_fcp r
		LEFT JOIN ${PUBLICO()}.cad_pgru g ON g.CODIGO = r.GRUPO AND r.GRUPO > 0
		LEFT JOIN ${PUBLICO()}.subgrupos s ON s.COD_GRUPO = r.GRUPO AND s.CODIGO = r.SUBGRUPO AND r.SUBGRUPO > 0
		LEFT JOIN ${PUBLICO()}.cad_pmar m ON m.CODIGO = r.MARCA AND r.MARCA > 0
		LEFT JOIN ${PUBLICO()}.class_fiscal c ON c.CODIGO = r.CLASS_FISCAL AND r.CLASS_FISCAL > 0
		WHERE r.CODIGO = :codigo`, { codigo });
	if (!r) return null;

	const nome = (valor) => (valor ? String(valor).trim() : '');
	const regra = {
		...r,
		codigo: codificar(r.codigo),
		aliquota: Number(r.aliquota).toFixed(2),
		grupo: r.grupo ? codificar(r.grupo) : '', grupo_nome: nome(r.grupo_nome),
		subgrupo: Number(r.subgrupo) || 0, subgrupo_nome: nome(r.subgrupo_nome),
		marca: r.marca ? codificar(r.marca) : '', marca_nome: nome(r.marca_nome),
		class_fiscal: r.class_fiscal ? codificar(r.class_fiscal) : '', class_fiscal_nome: nome(r.class_fiscal_nome),
		tipos_produto: [...String(r.tipo_prod || '')].map((c, i) => (c === 'S' ? i : -1)).filter((i) => i >= 0 && i < t.TIPOS_PRODUTO.length),
		itens: [],
	};
	if (regra.aplic_prod === 'E') regra.itens = await itensDaRegra(codigo, regra.subaplic_prod, tr);
	return regra;
}

const ITENS_JUNCAO = () => ({
	C: { juncao: `LEFT JOIN ${PUBLICO()}.class_fiscal x ON x.CODIGO = i.COD_ITEM`, nome: 'x.NCM', detalhe: 'x.DESCRICAO' },
	G: { juncao: `LEFT JOIN ${PUBLICO()}.cad_pgru x ON x.CODIGO = i.COD_ITEM`, nome: 'x.NOME', detalhe: "''" },
	P: { juncao: `LEFT JOIN ${PUBLICO()}.cad_prod x ON x.CODIGO = i.COD_ITEM`, nome: 'x.DESCRICAO', detalhe: "CONCAT_WS(' · ', NULLIF(TRIM(x.NUM_FABRICANTE), ''), NULLIF(TRIM(x.NUM_ORIGINAL), ''))" },
});

async function itensDaRegra(codigo, tipo, tr) {
	const { juncao, nome, detalhe } = ITENS_JUNCAO()[tipo] || ITENS_JUNCAO().P;
	const linhas = await consultarTr(tr, `SELECT i.COD_ITEM codigo, IFNULL(${nome}, '(não encontrado)') nome, IFNULL(${detalhe}, '') detalhe
		FROM ${PUBLICO()}.itens_regra_fcp i ${juncao} WHERE i.REGRA = :codigo AND i.TIPO = 'P' ORDER BY 2, 1`, { codigo });
	return linhas.map((l) => ({ codigo: codificar(l.codigo), nome: String(l.nome).trim(), detalhe: String(l.detalhe).trim() }));
}

async function lerOuFalhar(codigo, tr = null) {
	const regra = await ler(codigo, tr);
	if (!regra) throw new ErroRegraFcp('nao_encontrado', `Regra de FCP ${codificar(codigo)} não encontrada.`);
	return regra;
}

/** Listagem: busca (palavras na descrição, UF de destino ou código), filtro avançado, colunas escolhidas, ordem e página. */
async function listar(q, { permitido }) {
	await estrutura();
	const where = ['1 = 1'];
	const valores = {};
	const palavras = String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10);
	if (palavras.length) {
		const busca = [`(${palavras.map((p, i) => { valores[`p${i}`] = `%${p}%`; return `r.DESCRICAO LIKE :p${i}`; }).join(' AND ')})`];
		if (palavras.length === 1 && /^[a-z]{2}$/i.test(palavras[0])) {
			valores.uf = palavras[0].toUpperCase();
			busca.push('r.UF_DEST = :uf');
		}
		if (palavras.length === 1 && codigoReal(palavras[0])) {
			valores.codigo = codigoReal(palavras[0]);
			busca.push('r.CODIGO = :codigo');
		}
		where.push(`(${busca.join(' OR ')})`);
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => publico.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroRegraFcp('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const condicao = where.join(' AND ');
	const contar = async () => Number((await consultar(`SELECT COUNT(*) total FROM regras_fcp r WHERE ${condicao}`, valores))[0].total);
	if (q.somente_total === '1') return { total: await contar() };

	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? ` LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const sql = `SELECT r.CODIGO codigo, r.DESCRICAO descricao, CAST(r.ALIQUOTA AS CHAR) aliquota, r.APLIC_PROD aplic_prod, r.SUBAPLIC_PROD subaplic_prod
		${extras.map((c) => `, ${catalogo[c].sql} \`col_${c}\``).join('')}
		FROM regras_fcp r WHERE ${condicao} ORDER BY ${ordenacao(q.ordem, extras)}${pagina}`;
	const [total, linhas] = await Promise.all([contar(), consultar(sql, valores)]);
	return { total, data: linhas.map((l) => ({ ...l, codigo: codificar(l.codigo), aliquota: Number(l.aliquota).toFixed(2) })) };
}

function ordenacao(ordemPedida, extras) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, r.CODIGO`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, r.DESCRICAO, r.CODIGO`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return ORDEM_PADRAO;
}

const COLUNAS_GRAVADAS = ['descricao', 'tipo_trans', 'uf_dest', 'contribuinte', 'consumidor_final', 'atividade_empresa', 'aplic_prod', 'subaplic_prod',
	'grupo', 'subgrupo', 'marca', 'class_fiscal', 'tipo_prod', 'aliquota', 'base_aliquota', 'somar_total_nota'];

/** Grava a regra e os itens. Devolve o código da regra. */
async function gravarDados(dados, codigo, transaction) {
	const executar = (sql, replacements) => publico.query(sql, { replacements, transaction });
	let id = codigo;
	if (id) {
		await executar(`UPDATE ${PUBLICO()}.regras_fcp SET ${COLUNAS_GRAVADAS.map((c) => `${c.toUpperCase()} = :${c}`).join(', ')}, DATA_REGRA = NOW(), SINCRONIZADO = 0
			WHERE CODIGO = :id`, { ...dados, id });
		await executar(`DELETE FROM ${PUBLICO()}.itens_regra_fcp WHERE REGRA = :id`, { id });
	} else {
		const [resultado] = await executar(`INSERT INTO ${PUBLICO()}.regras_fcp (${COLUNAS_GRAVADAS.map((c) => c.toUpperCase()).join(', ')}, DATA_REGRA)
			VALUES (${COLUNAS_GRAVADAS.map((c) => `:${c}`).join(', ')}, NOW())`, dados);
		id = resultado;
	}
	if (dados.itens.length) {
		const valores = dados.itens.map((_, i) => `(:id, 'P', :i${i})`).join(', ');
		await executar(`INSERT INTO ${PUBLICO()}.itens_regra_fcp (REGRA, TIPO, COD_ITEM) VALUES ${valores}`,
			{ id, ...Object.fromEntries(dados.itens.map((c, i) => [`i${i}`, c])) });
	}
	return id;
}

/** A regra da tela conferida sem consultar o banco (lança 422): o que a simulação compara para saber se algo mudou. */
function normalizar(corpo) {
	const { dados, problemas } = lerDados(corpo || {});
	if (problemas.length) throw new ErroRegraFcp('invalido', problemas.join(' '), { erros: problemas });
	return dados;
}

/** A regra como está no banco, com os itens (para saber se mudou desde que uma alteração foi programada). */
async function bruta(codigo, tr = null, { travar = false } = {}) {
	const [colunas] = await consultarTr(tr, `SELECT * FROM ${PUBLICO()}.regras_fcp WHERE CODIGO = :codigo${travar ? ' FOR UPDATE' : ''}`, { codigo: Number(codigo) || 0 });
	if (!colunas) return null;
	return { colunas, itens: await consultarTr(tr, `SELECT TIPO tipo, COD_ITEM codigo FROM ${PUBLICO()}.itens_regra_fcp WHERE REGRA = :codigo ORDER BY TIPO, COD_ITEM`, { codigo }) };
}

/**
 * Confere e grava a regra (nova sem `codigo`) com os itens, na mesma transação. Devolve { antes, depois } no formato da
 * tela, com `codigo` = número da regra. `transaction`: a da simulação ou a da alteração programada.
 */
async function gravar(codigo, corpo, { transaction = null } = {}) {
	const rotina = async (tr) => {
		const atual = codigo ? await lerOuFalhar(codigo, tr) : null;
		const dados = await validar(corpo, codigo || null, tr);
		const id = await gravarDados(dados, codigo, tr);
		return { antes: atual && { ...atual, codigo: Number(codigo) }, depois: { ...await ler(id, tr), codigo: Number(id) } };
	};
	return transaction ? rotina(transaction) : publico.transaction(rotina);
}

/** Usos de cada regra: Map código -> ['12 produto(s) em orçamentos', ...]. */
async function usos(codigos) {
	const porCodigo = new Map();
	for (const uso of USOS()) {
		try {
			for (const linha of await consultar(uso.sql, { codigos })) {
				const codigo = Number(linha.codigo);
				const lista = porCodigo.get(codigo) || [];
				lista.push(`${Number(linha.qtd).toLocaleString('pt-BR')} ${uso.nome}`);
				porCodigo.set(codigo, lista);
			}
		} catch (erro) {
			if (!TABELA_AUSENTE.includes(codigoDoErro(erro))) throw erro;
		}
	}
	return porCodigo;
}

/**
 * Exclui as regras informadas (com os itens), tudo ou nada: se alguma não existir ou estiver em uso,
 * nenhuma é excluída. Devolve as regras excluídas (para o log).
 */
async function excluir(ids) {
	await estrutura();
	const codigos = [...new Set(String(ids).split(',').map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw new ErroRegraFcp('invalido', 'Informe as regras de FCP a excluir.');

	const registros = (await Promise.all(codigos.map(ler))).filter(Boolean);
	const encontrados = new Set(registros.map((r) => codigoReal(r.codigo)));
	const faltando = codigos.filter((c) => !encontrados.has(c));
	if (faltando.length) throw new ErroRegraFcp('nao_encontrado', `Regra(s) de FCP não encontrada(s): ${faltando.map(codificar).join(', ')}. Nada foi excluído.`);

	const emUso = await usos(codigos);
	if (emUso.size) {
		const bloqueados = registros.filter((r) => emUso.has(codigoReal(r.codigo)))
			.map((r) => ({ codigo: r.codigo, descricao: r.descricao, usos: emUso.get(codigoReal(r.codigo)) }));
		const lista = bloqueados.map((b) => `${b.descricao} (cód. ${b.codigo}): ${b.usos.join(', ')}`).join('; ');
		throw new ErroRegraFcp('em_uso', `Nenhuma regra de FCP foi excluída. Em uso: ${lista}.`, { bloqueados });
	}

	await publico.transaction(async (transaction) => {
		const executar = (sql) => publico.query(sql, { replacements: { codigos }, transaction });
		await executar('DELETE FROM itens_regra_fcp WHERE REGRA IN (:codigos)');
		await executar('DELETE FROM regras_fcp WHERE CODIGO IN (:codigos)');
	});
	return registros;
}

/* ---------- Opções e buscas do formulário ---------- */

async function opcoes() {
	await estrutura();
	return {
		transacoes: t.opcoes(t.TRANSACOES), atividades: t.opcoes(t.ATIVIDADES), sim_nao: t.opcoes(t.SIM_NAO),
		ufs: t.UFS.map((uf) => ({ valor: uf, texto: uf === '*' ? '(Indiferente)' : uf })), aplicacoes: t.opcoes(t.APLICACOES),
		tipos_item: t.opcoes(t.TIPOS_ITEM), bases: t.opcoes(t.BASES), tipos_produto: t.TIPOS_PRODUTO.map((texto, valor) => ({ valor, texto })),
	};
}

const pagina = (q, padrao = 30) => ({ limite: Math.min(Math.max(parseInt(q.limit, 10) || padrao, 1), 200), offset: Math.max(parseInt(q.offset, 10) || 0, 0) });
const termos = (q) => String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10);

/**
 * Busca paginada num cadastro: cada palavra precisa aparecer em algum dos campos de texto (ou ser o código).
 * de: FROM/JOIN; campos: colunas de texto; codigo: coluna do código; selecao: colunas devolvidas; ordem: ORDER BY.
 */
async function buscar(q, { de, campos, codigo, selecao, ordem, filtro = '', valoresFixos = {}, codificarCodigo = true }) {
	await estrutura();
	const { limite, offset } = pagina(q);
	const valores = { limite, offset, ...valoresFixos };
	const condicoes = termos(q).map((p, i) => {
		valores[`p${i}`] = `%${p}%`;
		valores[`c${i}`] = (codificarCodigo ? codigoReal(p) : Number(p)) || -1;
		return `(${campos.map((c) => `${c} LIKE :p${i}`).join(' OR ')} OR ${codigo} = :c${i})`;
	});
	if (filtro) condicoes.unshift(filtro);
	const where = condicoes.length ? `WHERE ${condicoes.join(' AND ')}` : '';
	const [{ total }] = await consultar(`SELECT COUNT(*) total ${de} ${where}`, valores);
	const data = await consultar(`SELECT ${selecao} ${de} ${where} ORDER BY ${ordem} LIMIT :limite OFFSET :offset`, valores);
	return {
		total: Number(total),
		data: data.map((l) => ({ ...l, nome: String(l.nome ?? '').trim(), detalhe: String(l.detalhe ?? '').trim(), codigo: codificarCodigo ? codificar(l.codigo) : Number(l.codigo) })),
	};
}

const buscarProdutos = (q) => buscar(q, {
	de: 'FROM cad_prod x', campos: ['x.DESCRICAO', 'x.NUM_FABRICANTE', 'x.NUM_ORIGINAL'], codigo: 'x.CODIGO', ordem: 'x.DESCRICAO, x.CODIGO',
	selecao: `x.CODIGO codigo, x.DESCRICAO nome, ${ITENS_JUNCAO.P.detalhe} detalhe`,
});
const buscarGrupos = (q) => buscar(q, {
	de: 'FROM cad_pgru x', campos: ['x.NOME'], codigo: 'x.CODIGO', ordem: 'x.NOME, x.CODIGO', selecao: "x.CODIGO codigo, x.NOME nome, '' detalhe",
});
const buscarMarcas = (q) => buscar(q, {
	de: 'FROM cad_pmar x', campos: ['x.DESCRICAO'], codigo: 'x.CODIGO', ordem: 'x.DESCRICAO, x.CODIGO', selecao: "x.CODIGO codigo, x.DESCRICAO nome, '' detalhe",
});
const buscarClassificacoes = (q) => buscar(q, {
	de: 'FROM class_fiscal x', campos: ['x.NCM', 'x.DESCRICAO'], codigo: 'x.CODIGO', ordem: 'x.NCM, x.CODIGO', selecao: 'x.CODIGO codigo, x.NCM nome, x.DESCRICAO detalhe',
});
/** Subgrupos de um grupo (o código do subgrupo é o do desktop, sem codificação, e só vale dentro do grupo). */
const buscarSubgrupos = (q) => buscar(q, {
	de: 'FROM subgrupos x', campos: ['x.DESCRICAO'], codigo: 'x.CODIGO', ordem: 'x.DESCRICAO, x.CODIGO', selecao: "x.CODIGO codigo, x.DESCRICAO nome, '' detalhe",
	filtro: 'x.COD_GRUPO = :grupo', valoresFixos: { grupo: codigoReal(q.grupo) || -1 }, codificarCodigo: false,
});

module.exports = {
	ErroRegraFcp, lerDados, validar, ler: lerOuFalhar, listar, normalizar, bruta, gravar, usos, excluir,
	opcoes, buscarProdutos, buscarGrupos, buscarSubgrupos, buscarMarcas, buscarClassificacoes,
};
