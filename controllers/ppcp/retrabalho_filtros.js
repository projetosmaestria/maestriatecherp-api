const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');

/*
 * Filtro avançado (CAMPOS) e colunas da grid (COLUNAS) de PPCP > Retrabalhos (services/ppcp/retrabalho.js).
 * A listagem é SQL sobre principal.retrabalho (apelido "r") com o pedido (o), o cliente (c), a rede/grupo do cliente
 * (rg = dealer), o produto (pr) e o subgrupo dele (sg), a classificação (k), a empresa (e) e a OP de retrabalho (opr).
 * Os custos (material do empenho, horas apontadas e custo da hora da empresa) entram por subconsulta (SQL abaixo).
 * Projeto: o do pedido (cad_orca.ID_PROJETO ou PROJETO_SERVICO_ID); o retrabalho registrado só com a OP usa o pedido de
 * origem da OP (ped_prod) — a mesma regra do Painel do projeto.
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const PROD = () => `${P()}_producao`;
const PUB = () => `${P()}_publico`;

/** Dias em que a resposta ao termo de entrega pelo WhatsApp é aceita (depois: "Sem resposta"). */
const PRAZO_TERMO = 7;

/** Expressões SQL dos custos de um retrabalho (apelido "r"), chamadas na hora de usar. */
const SQL = {
	material: (a = 'r') => `(SELECT COALESCE(SUM(ae.CUSTO * IF(ae.UTILIZADO > 0, ae.UTILIZADO, ae.QUANTIDADE)), 0) FROM ${PROD()}.ajuste_empenho ae WHERE ae.PRODUCAO = ${a}.OP_RETRABALHO AND ${a}.OP_RETRABALHO > 0)`,
	horas: (a = 'r') => `(SELECT COALESCE(SUM(TIME_TO_SEC(ap.TEMPO_GASTO)), 0) / 3600 FROM ${PROD()}.apontamento ap WHERE ap.PRODUCAO = ${a}.OP_RETRABALHO AND ${a}.OP_RETRABALHO > 0)`,
	custoHora: (a = 'r') => `COALESCE((SELECT ep.retrabalho_custo_hora FROM ${PRI()}.empresa_parametros ep WHERE ep.empresa_id = ${a}.FILIAL LIMIT 1), 0)`,
	maoObra: (a = 'r') => `ROUND(${SQL.horas(a)} * ${SQL.custoHora(a)}, 2)`,
	// Despesas do retrabalho (services/ppcp/retrabalho_despesa.js): pendentes e aprovadas entram no custo; recusadas não
	despesas: (a = 'r') => `(SELECT COALESCE(SUM(d.VALOR), 0) FROM ${PRI()}.retrabalho_despesa d WHERE d.RETRABALHO = ${a}.CODIGO AND d.SITUACAO <> 'R')`,
	despesasPendentes: (a = 'r') => `(SELECT COUNT(*) FROM ${PRI()}.retrabalho_despesa d WHERE d.RETRABALHO = ${a}.CODIGO AND d.SITUACAO = 'P')`,
	// Títulos a pagar vinculados ao retrabalho (fora os gerados pelas despesas dele): services/ppcp/retrabalho_vinculos.js
	gastosVinculados: (a = 'r') => require('../../services/ppcp/retrabalho_vinculos').SQL.gastosVinculados(a),
	total: (a = 'r') => `ROUND(${SQL.material(a)} + ${SQL.horas(a)} * ${SQL.custoHora(a)} + ${SQL.despesas(a)} + ${SQL.gastosVinculados(a)}, 2)`,
	// Fotos e arquivos do retrabalho (os comprovantes das despesas ficam fora: DESPESA preenchido)
	anexos: (a = 'r') => `(SELECT COUNT(*) FROM ${PRI()}.retrabalho_anexo an WHERE an.RETRABALHO = ${a}.CODIGO AND an.DESPESA IS NULL)`,
	// Data usada no período: a da ocorrência; sem ela, a de abertura
	dataPeriodo: (a = 'r') => `COALESCE(${a}.DATA_OCORRENCIA, ${a}.DATA_ABERTURA)`,
	// Dias da ocorrência (sem ela, da abertura) até a resolução; ainda não resolvido (ou sem a data), até hoje
	diasResolucao: (a = 'r') => `DATEDIFF(IF(${a}.SITUACAO = 'R', IFNULL(${a}.DATA_RESOLUCAO, CURDATE()), CURDATE()), ${SQL.dataPeriodo(a)})`,
	// Projeto do retrabalho (um só, para agrupar): o do pedido; sem pedido, o do pedido de origem da OP original
	projeto: (a = 'r') => `COALESCE(NULLIF(o.ID_PROJETO, 0), NULLIF(o.PROJETO_SERVICO_ID, 0), IF(${a}.PEDIDO = 0 AND ${a}.OP > 0,
		(SELECT MIN(COALESCE(NULLIF(o2.ID_PROJETO, 0), NULLIF(o2.PROJETO_SERVICO_ID, 0))) FROM ${PROD()}.ped_prod pp
			JOIN ${PRI()}.cad_orca o2 ON o2.CODIGO = pp.PEDIDO WHERE pp.PRODUCAO = ${a}.OP), NULL))`,
	projetoNome: (a = 'r') => `(SELECT CONCAT(pj.ID_PROJETO, ' - ', TRIM(pj.DESCRICAO)) FROM ${PUB()}.projeto pj WHERE pj.ID_PROJETO = ${SQL.projeto(a)})`,
	/** Retrabalhos de algum dos projetos (`:nome` = lista de códigos), pelo pedido ou pelo pedido de origem da OP. */
	doProjeto: (nome, a = 'r') => `(o.ID_PROJETO IN (:${nome}) OR o.PROJETO_SERVICO_ID IN (:${nome}) OR (${a}.PEDIDO = 0 AND ${a}.OP > 0 AND ${a}.OP IN (
		SELECT pp.PRODUCAO FROM ${PROD()}.ped_prod pp JOIN ${PRI()}.cad_orca o2 ON o2.CODIGO = pp.PEDIDO
		WHERE o2.ID_PROJETO IN (:${nome}) OR o2.PROJETO_SERVICO_ID IN (:${nome}))))`,
	pedidoNumero: () => "COALESCE(NULLIF(NULLIF(TRIM(o.ID_INTERNA), ''), '0'), CAST(o.CODIGO AS CHAR))",
	cliente: () => "COALESCE(NULLIF(TRIM(c.APELIDO), ''), TRIM(c.NOME))",
	// Situação do último termo de entrega (services/ppcp/retrabalho_termo.js): N sem termo, G aguardando assinatura,
	// A aguardando resposta, C confirmado, D com problema, F falha no envio (fila do XKEYchat), X sem resposta no prazo
	termo: (a = 'r') => `IFNULL((SELECT CASE
			WHEN t.SITUACAO = 'A' AND xe.SITUACAO IN ('FALHA', 'CANCELADO', 'BLOQUEADO') THEN 'F'
			WHEN t.SITUACAO = 'A' AND t.DATA_ENVIO < DATE_SUB(NOW(), INTERVAL ${PRAZO_TERMO} DAY) THEN 'X'
			ELSE t.SITUACAO END
		FROM ${PRI()}.retrabalho_termo t LEFT JOIN ${PRI()}.xkeychat_envio xe ON xe.ID = t.ENVIO_ID
		WHERE t.RETRABALHO = ${a}.CODIGO ORDER BY t.ID DESC LIMIT 1), 'N')`,
};

const SITUACOES = [
	{ valor: 'A', texto: 'Aberto' },
	{ valor: 'P', texto: 'Em produção' },
	{ valor: 'E', texto: 'Enviado' },
	{ valor: 'R', texto: 'Resolvido' },
];
const TERMOS = [
	{ valor: 'N', texto: 'Sem termo' },
	{ valor: 'G', texto: 'Aguardando assinatura' },
	{ valor: 'A', texto: 'Aguardando resposta' },
	{ valor: 'C', texto: 'Confirmado' },
	{ valor: 'D', texto: 'Com problema' },
	{ valor: 'F', texto: 'Falha no envio' },
	{ valor: 'X', texto: 'Sem resposta' },
];
const ORIGENS = [
	{ valor: 'W', texto: 'MaestriaTech' },
	{ valor: 'A', texto: 'Aplicativo' },
	{ valor: 'I', texto: 'Importação da planilha' },
];

/** Campos do filtro avançado. */
function campos() {
	return {
		codigo: { rotulo: 'Número do retrabalho', grupo: 'Retrabalho', tipo: 'numero', sql: 'r.CODIGO' },
		id_origem: { rotulo: 'ID da planilha', grupo: 'Retrabalho', tipo: 'texto', sql: "IFNULL(r.ID_ORIGEM, '')" },
		situacao: { rotulo: 'Situação', grupo: 'Retrabalho', tipo: 'lista', valorTexto: true, sql: 'r.SITUACAO' },
		classificacao: { rotulo: 'Classificação', grupo: 'Retrabalho', tipo: 'lista', sql: 'IFNULL(r.CLASSIFICACAO, 0)', semValor: 'r.CLASSIFICACAO IS NULL' },
		descricao: { rotulo: 'Descrição', grupo: 'Retrabalho', tipo: 'texto', sql: 'r.DESCRICAO' },
		origem: { rotulo: 'Origem do registro', grupo: 'Retrabalho', tipo: 'lista', valorTexto: true, sql: 'r.ORIGEM' },
		data_abertura: { rotulo: 'Data de abertura', grupo: 'Datas', tipo: 'data', sql: 'r.DATA_ABERTURA' },
		data_ocorrencia: { rotulo: 'Data da ocorrência', grupo: 'Datas', tipo: 'data', sql: 'r.DATA_OCORRENCIA' },
		data_resolucao: { rotulo: 'Data da resolução', grupo: 'Datas', tipo: 'data', sql: 'r.DATA_RESOLUCAO' },
		dias_aberto: { rotulo: 'Dias em aberto', grupo: 'Datas', tipo: 'numero', sql: "DATEDIFF(IF(r.SITUACAO = 'R', IFNULL(r.DATA_RESOLUCAO, CURDATE()), CURDATE()), r.DATA_ABERTURA)", ajuda: 'Da abertura até a resolução (ou até hoje, se ainda não resolvido).' },
		dias_resolucao: { rotulo: 'Dias até a resolução', grupo: 'Datas', tipo: 'numero', sql: SQL.diasResolucao(), ajuda: 'Da ocorrência (sem ela, da abertura) até a resolução; se ainda não resolvido, até hoje.' },
		pedido: { rotulo: 'Pedido (código)', grupo: 'Pedido e cliente', tipo: 'numero', sql: 'r.PEDIDO' },
		pedido_numero: { rotulo: 'Número do pedido (ID interno)', grupo: 'Pedido e cliente', tipo: 'texto', sql: "IFNULL(o.ID_INTERNA, '')" },
		cliente: { rotulo: 'Cliente (nome ou apelido)', grupo: 'Pedido e cliente', tipo: 'texto', sql: "CONCAT(IFNULL(c.NOME, ''), ' ', IFNULL(c.APELIDO, ''))" },
		dealer: { rotulo: 'Dealer (rede/grupo do cliente)', grupo: 'Pedido e cliente', tipo: 'lista', sql: 'IFNULL(c.REDE_GRUPO, 0)', semValor: 'IFNULL(c.REDE_GRUPO, 0) = 0' },
		cidade: { rotulo: 'Cidade do cliente', grupo: 'Pedido e cliente', tipo: 'texto', sql: "IFNULL(c.CIDADE, '')" },
		uf: { rotulo: 'UF do cliente', grupo: 'Pedido e cliente', tipo: 'texto', sql: "IFNULL(c.ESTADO, '')" },
		empresa: { rotulo: 'Empresa', grupo: 'Pedido e cliente', tipo: 'lista', sql: 'r.FILIAL' },
		projeto: { rotulo: 'Projeto (código)', grupo: 'Projeto', tipo: 'numero', sql: `IFNULL(${SQL.projeto()}, 0)`, ajuda: 'O projeto do pedido (ou do pedido de origem da OP).' },
		projeto_descricao: { rotulo: 'Projeto (descrição)', grupo: 'Projeto', tipo: 'texto', sql: `IFNULL(${SQL.projetoNome()}, '')` },
		tem_projeto: { rotulo: 'Tem projeto', grupo: 'Projeto', tipo: 'sn', sql: `IF(${SQL.projeto()} IS NULL, 'N', 'S')` },
		op: { rotulo: 'OP original', grupo: 'Produção', tipo: 'numero', sql: 'r.OP' },
		produto: { rotulo: 'Produto (descrição)', grupo: 'Produção', tipo: 'texto', sql: "IFNULL(pr.DESCRICAO, '')" },
		produto_codigo: { rotulo: 'Produto (código)', grupo: 'Produção', tipo: 'numero', sql: 'r.PRODUTO' },
		subgrupo: { rotulo: 'Subgrupo do produto', grupo: 'Produção', tipo: 'texto', sql: "IFNULL(sg.DESCRICAO, '')" },
		op_retrabalho: { rotulo: 'OP de retrabalho', grupo: 'Custos', tipo: 'numero', sql: 'r.OP_RETRABALHO' },
		tem_op_retrabalho: { rotulo: 'Tem OP de retrabalho', grupo: 'Custos', tipo: 'sn', sql: "IF(r.OP_RETRABALHO > 0, 'S', 'N')" },
		custo_material: { rotulo: 'Custo de material', grupo: 'Custos', tipo: 'numero', sql: SQL.material() },
		horas: { rotulo: 'Horas apontadas', grupo: 'Custos', tipo: 'numero', sql: SQL.horas() },
		despesas: { rotulo: 'Despesas (valor)', grupo: 'Custos', tipo: 'numero', sql: SQL.despesas(), ajuda: 'Soma das despesas pendentes e aprovadas (as recusadas ficam fora).' },
		despesas_pendentes: { rotulo: 'Despesas aguardando aprovação (quantidade)', grupo: 'Custos', tipo: 'numero', sql: SQL.despesasPendentes() },
		tem_despesa_pendente: { rotulo: 'Tem despesa aguardando aprovação', grupo: 'Custos', tipo: 'sn', sql: `IF(${SQL.despesasPendentes()} > 0, 'S', 'N')` },
		gastos_vinculados: { rotulo: 'Outros gastos vinculados (valor)', grupo: 'Custos', tipo: 'numero', sql: SQL.gastosVinculados(), ajuda: 'Contas a pagar vinculadas ao retrabalho, fora as geradas pelas despesas dele.' },
		vinculos_compra: { rotulo: 'Tem compra ou conta a pagar vinculada', grupo: 'Custos', tipo: 'sn', sql: `IF(EXISTS (SELECT 1 FROM ${PRI()}.cad_comp vc WHERE vc.RETRABALHO_ID = r.CODIGO) OR EXISTS (SELECT 1 FROM ${PRI()}.solic_compra vs WHERE vs.RETRABALHO_ID = r.CODIGO) OR EXISTS (SELECT 1 FROM ${PRI()}.solic_servico vv WHERE vv.RETRABALHO_ID = r.CODIGO) OR EXISTS (SELECT 1 FROM ${PRI()}.solic_compra_sem_cadastro vn WHERE vn.RETRABALHO_ID = r.CODIGO) OR EXISTS (SELECT 1 FROM ${P()}_financeiro.ct_pagar vp WHERE vp.RETRABALHO_ID = r.CODIGO), 'S', 'N')` },
		custo_total: { rotulo: 'Custo total', grupo: 'Custos', tipo: 'numero', sql: SQL.total() },
		anexos: { rotulo: 'Quantidade de fotos/arquivos', grupo: 'Retrabalho', tipo: 'numero', sql: SQL.anexos() },
		termo: { rotulo: 'Termo de entrega (situação)', grupo: 'Termo de entrega', tipo: 'lista', valorTexto: true, sql: SQL.termo(), ajuda: 'Situação do último termo de entrega do retrabalho.' },
		termo_responsavel: { rotulo: 'Termo de entrega: responsável na obra', grupo: 'Termo de entrega', tipo: 'texto', sql: `IFNULL((SELECT t.RESPONSAVEL FROM ${PRI()}.retrabalho_termo t WHERE t.RETRABALHO = r.CODIGO ORDER BY t.ID DESC LIMIT 1), '')` },
		termo_data_entrega: { rotulo: 'Termo de entrega: data da entrega', grupo: 'Termo de entrega', tipo: 'data', sql: `(SELECT t.DATA_ENTREGA FROM ${PRI()}.retrabalho_termo t WHERE t.RETRABALHO = r.CODIGO ORDER BY t.ID DESC LIMIT 1)` },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela: retrabalho (número + ID da planilha), situacao (selo), cliente (nome com
 * cidade/UF abaixo), pedido (número interno com o código abaixo). `ordem` é o campo de ordenação aceito pela API.
 */
function colunas() {
	return {
		codigo: { rotulo: 'Retrabalho', grupo: 'Retrabalho', tipo: 'retrabalho', fixa: true, padrao: true, dado: 'codigo', ordem: 'codigo' },
		data_ocorrencia: { rotulo: 'Ocorrência', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'data_ocorrencia', ordem: 'data_ocorrencia' },
		pedido: { rotulo: 'Pedido', grupo: 'Pedido e cliente', tipo: 'pedido', padrao: true, dado: 'pedido_numero', ordem: 'pedido' },
		cliente: { rotulo: 'Cliente', grupo: 'Pedido e cliente', tipo: 'cliente', padrao: true, dado: 'cliente_nome', ordem: 'cliente' },
		dealer: { rotulo: 'Dealer', grupo: 'Pedido e cliente', tipo: 'texto', padrao: true, dado: 'dealer', ordem: 'dealer' },
		classificacao: { rotulo: 'Classificação', grupo: 'Retrabalho', tipo: 'texto', padrao: true, dado: 'classificacao_nome', ordem: 'classificacao' },
		situacao: { rotulo: 'Situação', grupo: 'Retrabalho', tipo: 'situacao', padrao: true, dado: 'situacao', ordem: 'situacao' },

		data_abertura: { rotulo: 'Abertura', grupo: 'Datas', tipo: 'data', dado: 'data_abertura', ordem: 'data_abertura' },
		data_resolucao: { rotulo: 'Resolução', grupo: 'Datas', tipo: 'data', dado: 'data_resolucao', ordem: 'data_resolucao' },
		dias_resolucao: { rotulo: 'Dias até a resolução', grupo: 'Datas', tipo: 'numero', sql: SQL.diasResolucao() },
		descricao: { rotulo: 'Descrição', grupo: 'Retrabalho', tipo: 'texto', dado: 'descricao' },
		produto: { rotulo: 'Produto', grupo: 'Produção', tipo: 'texto', dado: 'produto_descricao', ordem: 'produto' },
		subgrupo: { rotulo: 'Subgrupo', grupo: 'Produção', tipo: 'texto', dado: 'subgrupo' },
		op: { rotulo: 'OP original', grupo: 'Produção', tipo: 'numero', dado: 'op', ordem: 'op' },
		cidade: { rotulo: 'Cidade', grupo: 'Pedido e cliente', tipo: 'texto', dado: 'cidade' },
		uf: { rotulo: 'UF', grupo: 'Pedido e cliente', tipo: 'texto', dado: 'uf' },
		empresa: { rotulo: 'Empresa', grupo: 'Pedido e cliente', tipo: 'texto', dado: 'empresa' },
		projeto: { rotulo: 'Projeto', grupo: 'Projeto', tipo: 'texto', sql: SQL.projetoNome() },
		id_origem: { rotulo: 'ID da planilha', grupo: 'Retrabalho', tipo: 'texto', dado: 'id_origem', ordem: 'id_origem' },
		origem: { rotulo: 'Origem', grupo: 'Retrabalho', tipo: 'texto', dado: 'origem_nome' },
		op_retrabalho: { rotulo: 'OP de retrabalho', grupo: 'Custos', tipo: 'numero', dado: 'op_retrabalho', ordem: 'op_retrabalho' },
		custo_material: { rotulo: 'Material', grupo: 'Custos', tipo: 'moeda', sql: `ROUND(${SQL.material()}, 2)` },
		horas: { rotulo: 'Horas', grupo: 'Custos', tipo: 'quantidade', sql: `ROUND(${SQL.horas()}, 2)` },
		mao_obra: { rotulo: 'Mão de obra', grupo: 'Custos', tipo: 'moeda', sql: SQL.maoObra() },
		despesas: { rotulo: 'Despesas', grupo: 'Custos', tipo: 'moeda', dado: 'despesas', ordem: 'despesas' },
		despesas_pendentes: { rotulo: 'Despesas a aprovar', grupo: 'Custos', tipo: 'numero', dado: 'despesas_pendentes', ordem: 'despesas_pendentes' },
		gastos_vinculados: { rotulo: 'Outros gastos vinculados', grupo: 'Custos', tipo: 'moeda', sql: `ROUND(${SQL.gastosVinculados()}, 2)` },
		custo_total: { rotulo: 'Custo total', grupo: 'Custos', tipo: 'moeda', sql: SQL.total() },
		anexos: { rotulo: 'Fotos/arquivos', grupo: 'Retrabalho', tipo: 'numero', dado: 'qtd_anexos' },
		criado_por: { rotulo: 'Registrado por', grupo: 'Retrabalho', tipo: 'texto', dado: 'criado_por_nome' },
		termo: { rotulo: 'Termo de entrega', grupo: 'Termo de entrega', tipo: 'termo', dado: 'termo_situacao', ordem: 'termo' },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Em aberto (não resolvidos)', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['A', 'P', 'E'] }] } },
	{ nome: 'Sem classificação', definicao: { op: 'E', itens: [{ campo: 'classificacao', operador: 'vazio' }] } },
	{ nome: 'Sem OP de retrabalho', definicao: { op: 'E', itens: [{ campo: 'tem_op_retrabalho', operador: 'nao' }, { campo: 'situacao', operador: 'nao_em', valor: ['R'] }] } },
	{ nome: 'Abertos há mais de 30 dias', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'nao_em', valor: ['R'] }, { campo: 'data_abertura', operador: 'mais_de_dias', valor: 30 }] } },
	{ nome: 'Enviados sem termo de entrega', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['E'] }, { campo: 'termo', operador: 'em', valor: ['N'] }] } },
	{ nome: 'Termo aguardando ou sem resposta', definicao: { op: 'E', itens: [{ campo: 'termo', operador: 'em', valor: ['G', 'A', 'X', 'F'] }] } },
	{ nome: 'Termo com problema', definicao: { op: 'E', itens: [{ campo: 'termo', operador: 'em', valor: ['D'] }] } },
	{ nome: 'Com despesas a aprovar', definicao: { op: 'E', itens: [{ campo: 'tem_despesa_pendente', operador: 'sim' }] } },
	{ nome: 'Ocorridos nos últimos 90 dias', definicao: { op: 'E', itens: [{ campo: 'data_ocorrencia', operador: 'ultimos_dias', valor: 90 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** Opções das listas: classificações, dealers, empresas liberadas, situações e origens. */
async function opcoes(req) {
	const consultar = (sql) => principal.query(sql, { type: QueryTypes.SELECT }).catch(() => []);
	const [classificacoes, dealers, empresas] = await Promise.all([
		consultar(`SELECT CODIGO valor, NOME nome, ATIVO ativo FROM ${PRI()}.retrabalho_classificacao ORDER BY NOME`),
		consultar(`SELECT CODIGO valor, TRIM(NOME) nome FROM ${P()}_publico.redes_grupos WHERE TRIM(NOME) <> '' ORDER BY NOME`),
		consultar(`SELECT e.FILIAL valor, COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), TRIM(e.NOME_REDUZ)) nome FROM ${PRI()}.empresas e WHERE 1 = 1${await filiais.condicao(req, 'e.FILIAL')} ORDER BY e.FILIAL`),
	]);
	return {
		classificacao: classificacoes.map((k) => ({ valor: Number(k.valor), texto: `${k.nome}${k.ativo === 'N' ? ' (inativa)' : ''}` })),
		dealer: dealers.map((d) => ({ valor: Number(d.valor), texto: d.nome })),
		empresa: empresas.map((e) => ({ valor: Number(e.valor), texto: `${e.valor} - ${e.nome || ''}` })),
		situacao: SITUACOES,
		origem: ORIGENS,
		termo: TERMOS,
	};
}

/** GET /retrabalho/filtros — campos, operadores, opções das listas, filtros prontos e o catálogo das colunas. */
async function catalogo(req, res) {
	try {
		const listas = await opcoes(req);
		const permitir = await permitido(req);
		const lista = catalogoPublico(campos(), permitir).map((c) => (listas[c.campo] ? { ...c, opcoes: listas[c.campo] } : c));
		res.json({ campos: lista, colunas: require('../../utils/colunas_grid').catalogoPublico(colunas(), permitir), atalhos: ATALHOS, opcoes: listas });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros dos retrabalhos:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, opcoes, SQL, SITUACOES, ORIGENS, TERMOS, ATALHOS, PRAZO_TERMO };
