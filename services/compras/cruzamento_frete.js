const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * RELATÓRIO CRUZAMENTO DE FRETE (desktop _Shared/forms_relatorio/u_relatorioCruzamentoFrete.pas +
 * RELATORIO/arquivos_de_relatorio/relatorioCruzamentoFrete.fr3; menu Compras > Arquivos Transportadora).
 *
 * Compara, nota a nota, o frete cobrado na nota (cad_nf.VALOR_FRETE), o frete calculado pela API no pedido
 * (cad_orca.VALOR_FRETE_API) e o frete do CT-e que referenciou a nota (nota de transação tipo H em fatur_refer).
 * Mesmas regras do desktop: só notas com algum frete (nota, pedido ou API), sem as canceladas/rejeitadas no filtro do
 * período, e a nota avulsa (incluída pelo código) entra mesmo cancelada, com o aviso. Diferenças de propósito
 * (docs/cruzamento_frete/01_levantamento.md):
 *   - o frete do CT-e vem numa subconsulta (o desktop fazia uma consulta por nota); com mais de um CT-e
 *     referenciando a nota, vale o mais recente (o desktop lia o primeiro que o banco devolvesse);
 *   - a impressão das notas selecionadas usa a mesma regra da tela (a nota avulsa cancelada também sai; o fr3 a tirava).
 *
 * Só leitura. A visibilidade (empresas liberadas) vem pronta do controller em `f.condicaoVisivel` (" AND nf.FILIAL IN (...)").
 */

const PRINCIPAL = () => bancoEmpresa.banco('principal');
const PUBLICO = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const numero = (v) => Number(v) || 0;
const texto = (v) => String(v ?? '').trim();
const dataIso = (v) => {
	if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString().slice(0, 10);
	const t = texto(v).slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(t) && t > '1900-01-01' ? t : '';
};

// Nota com algum frete: na nota, no pedido ou calculado pela API (regra do desktop e do fr3)
const COM_FRETE = '(nf.VALOR_FRETE > 0 OR o.VALOR_FRETE > 0 OR o.VALOR_FRETE_API > 0)';
const NAO_CANCELADA = "COALESCE(nf.CANCELADA, 'N') <> 'S' AND COALESCE(nf.SITUACAO_NFE, '') NOT IN ('C', 'R')";

// Frete do CT-e (nota de transação tipo H) que referenciou a nota; com mais de um, o mais recente
const FRETE_CTE = () => `COALESCE((SELECT ori.VALOR_FRETE
		FROM ${PRINCIPAL()}.fatur_refer fr
		JOIN ${PRINCIPAL()}.cad_nf ori ON ori.CODIGO = fr.REFERENCIADOR
		JOIN ${PRINCIPAL()}.transacoes tc ON tc.FILIAL = ori.FILIAL AND tc.CODIGO = ori.TRANSACAO
		WHERE fr.REFERENCIADO = nf.CODIGO AND tc.TIPO = 'H'
		ORDER BY fr.REFERENCIADOR DESC LIMIT 1), 0)`;

const DE = () => `FROM ${PRINCIPAL()}.cad_nf nf
	LEFT JOIN ${PRINCIPAL()}.cad_orca o ON o.CODIGO = nf.PEDIDO
	LEFT JOIN ${PRINCIPAL()}.series s ON s.FILIAL = nf.FILIAL AND s.CODIGO = nf.SERIE
	LEFT JOIN ${PRINCIPAL()}.transacoes t ON t.FILIAL = nf.FILIAL AND t.CODIGO = nf.TRANSACAO
	LEFT JOIN ${PUBLICO()}.cad_clie c ON c.CODIGO = nf.CODIGO_CLI_FOR AND nf.CLI_FOR = 'C'
	LEFT JOIN ${PUBLICO()}.cad_forn f ON f.CODIGO = nf.CODIGO_CLI_FOR AND nf.CLI_FOR = 'F'
	LEFT JOIN ${PUBLICO()}.cad_forn tra ON tra.CODIGO = nf.TRANSPORTADORA
	LEFT JOIN ${PUBLICO()}.cad_vend v ON v.CODIGO = nf.VEND1`;

const CAMPOS = () => `nf.CODIGO codigo, nf.FILIAL filial, nf.NUMERO_NF numero_nf, nf.SERIE serie, TRIM(s.NOME) serie_nome,
	nf.DATA_EMISSAO data_emissao, nf.PEDIDO pedido, TRIM(o.PEDIDO_PARCEIRO_PRECODE) pedido_externo,
	nf.VEND1 vendedor, TRIM(v.NOME) vendedor_nome, TRIM(v.APELIDO) vendedor_apelido,
	nf.CLI_FOR cli_for, nf.CODIGO_CLI_FOR cli_for_codigo,
	TRIM(IF(nf.CLI_FOR = 'C', c.NOME, f.RAZAO_SOCIAL)) cli_for_nome,
	TRIM(IF(nf.CLI_FOR = 'C', c.CIDADE, f.CIDADE)) cidade,
	TRIM(IF(nf.CLI_FOR = 'C', c.ESTADO, f.ESTADO)) uf,
	nf.TRANSPORTADORA transportadora,
	TRIM(IF(t.TIPO = 'H', f.RAZAO_SOCIAL, tra.RAZAO_SOCIAL)) transportadora_nome,
	COALESCE(nf.VALOR_FRETE, 0) frete_nota, COALESCE(o.VALOR_FRETE, 0) frete_pedido, COALESCE(o.VALOR_FRETE_API, 0) frete_api,
	${FRETE_CTE()} frete_cte,
	IF(COALESCE(nf.CANCELADA, 'N') = 'S' OR COALESCE(nf.SITUACAO_NFE, '') IN ('C', 'R'), 1, 0) cancelada`;

/**
 * WHERE do relatório:
 *   - `notas` (impressão das selecionadas): só esses códigos;
 *   - senão, o filtro do período (empresa, transportadora, vendedor, sem canceladas) mais as notas `incluir`
 *     (incluídas pelo código, entram mesmo canceladas, como no desktop).
 * Sempre: nota com algum frete e empresa liberada ao usuário.
 */
function montarFiltro(f) {
	const repl = {};
	let escopo;
	if (f.notas && f.notas.length) {
		repl.notas = f.notas;
		escopo = 'nf.CODIGO IN (:notas)';
	} else {
		const w = [NAO_CANCELADA, 'nf.DATA_EMISSAO >= :di', 'nf.DATA_EMISSAO <= :df'];
		repl.di = f.data_inicial;
		repl.df = f.data_final;
		if (f.empresa) { repl.empresa = f.empresa; w.push('nf.FILIAL = :empresa'); }
		if (f.transportadora) { repl.transportadora = f.transportadora; w.push('nf.TRANSPORTADORA = :transportadora'); }
		if (f.vendedor) { repl.vendedor = f.vendedor; w.push('nf.VEND1 = :vendedor'); }
		escopo = `(${w.join(' AND ')})`;
		if (f.incluir && f.incluir.length) {
			repl.incluir = f.incluir;
			escopo = `(${escopo} OR nf.CODIGO IN (:incluir))`;
		}
	}
	return { where: `WHERE ${COM_FRETE} AND ${escopo}${f.condicaoVisivel || ''}`, repl };
}

function linha(r) {
	return {
		codigo: numero(r.codigo),
		filial: numero(r.filial),
		numero_nf: numero(r.numero_nf),
		serie: numero(r.serie),
		serie_nome: texto(r.serie_nome),
		data_emissao: dataIso(r.data_emissao),
		pedido: numero(r.pedido),
		pedido_externo: texto(r.pedido_externo),
		vendedor: numero(r.vendedor),
		vendedor_nome: texto(r.vendedor_nome),
		vendedor_apelido: texto(r.vendedor_apelido),
		cli_for: texto(r.cli_for),
		cli_for_codigo: numero(r.cli_for_codigo),
		cli_for_nome: texto(r.cli_for_nome),
		cidade: texto(r.cidade),
		uf: texto(r.uf),
		transportadora: numero(r.transportadora),
		transportadora_nome: texto(r.transportadora_nome),
		frete_nota: numero(r.frete_nota),
		frete_pedido: numero(r.frete_pedido),
		frete_api: numero(r.frete_api),
		frete_cte: numero(r.frete_cte),
		cancelada: numero(r.cancelada) === 1,
	};
}

const arred2 = (v) => Math.round((numero(v) + Number.EPSILON) * 100) / 100;

/** Quantidade de notas e soma de cada frete no filtro inteiro (o rodapé do fr3 e os totais da tela do desktop). */
async function totalizar(f) {
	const { where, repl } = montarFiltro(f);
	const [t] = await consultar(`SELECT COUNT(*) notas, SUM(x.frete_nota) frete_nota, SUM(x.frete_api) frete_api, SUM(x.frete_cte) frete_cte
		FROM (SELECT COALESCE(nf.VALOR_FRETE, 0) frete_nota, COALESCE(o.VALOR_FRETE_API, 0) frete_api, ${FRETE_CTE()} frete_cte
			${DE()} ${where}) x`, repl);
	return {
		notas: numero(t && t.notas),
		frete_nota: arred2(t && t.frete_nota),
		frete_api: arred2(t && t.frete_api),
		frete_cte: arred2(t && t.frete_cte),
	};
}

/** Notas do filtro, da emissão mais recente para a mais antiga (ordem do desktop). limit -1 = todas. */
async function listar(f, { offset = 0, limit = -1 } = {}) {
	const { where, repl } = montarFiltro(f);
	const pagina = limit > 0 ? ` LIMIT ${Number(limit)} OFFSET ${Number(offset) || 0}` : '';
	const linhas = await consultar(`SELECT ${CAMPOS()} ${DE()} ${where} ORDER BY nf.DATA_EMISSAO DESC, nf.CODIGO DESC${pagina}`, repl);
	return linhas.map(linha);
}

/** Nota avulsa pelo código (botão "Incluir nota"): com algum frete e empresa liberada; cancelada vem com cancelada = true. */
async function nota(codigo, condicaoVisivel = '') {
	const [r] = await consultar(`SELECT ${CAMPOS()} ${DE()} WHERE nf.CODIGO = :codigo AND ${COM_FRETE}${condicaoVisivel}`, { codigo });
	return r ? linha(r) : null;
}

/** Empresas ativas liberadas ao usuário (`condicao` = " AND e.FILIAL IN (...)" ou ""). */
async function empresas(condicao = '') {
	const linhas = await consultar(`SELECT e.FILIAL filial, TRIM(e.NOME_REDUZ) nome FROM ${PRINCIPAL()}.empresas e
		WHERE COALESCE(e.SITUACAO, 'A') = 'A'${condicao} ORDER BY e.FILIAL`);
	return linhas.map((e) => ({ codigo: numero(e.filial), nome: texto(e.nome) || `Empresa ${e.filial}` }));
}

module.exports = { montarFiltro, totalizar, listar, nota, empresas, linha };
