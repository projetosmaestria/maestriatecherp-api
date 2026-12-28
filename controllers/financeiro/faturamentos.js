const Sequelize = require("sequelize");
const bancoEmpresa = require('../../utils/banco_empresa');
const Op = Sequelize.Op;
const Faturamento = require("../../models/financeiro/faturamentos");
const Serie = require("../../models/geral/series");
const Cliente = require("../../models/geral/cliente");
const Colaborador = require("../../models/vendas/colaborador");
const Fornecedor = require("../../models/compra/fornecedor");
const ContasPagar = require("../../models/financeiro/contas_pagar");
const VendNf = require("../../models/financeiro/vend_nf");
const Transacoes = require("../../models/geral/transacoes");
const helper = require("../../utils/helper.util");
const FaturamentoService = require("../../services/financeiro/faturamento");
const FaturamentoEntrada = require("../../services/financeiro/faturamento_entrada");
const precos = require("../../services/precos");
const pedidoNaNota = require("../../services/compra/pedido_na_nota");
const conferenciaXml = require("../../services/compra/xml_nota/conferencia");
const conferenciaNfse = require('../../services/compra/xml_nfse/conferencia');
const { ehNfse } = require('../../services/compra/xml_nfse/leitura');
const diferencasXml = require("../../services/compra/xml_nota/diferencas");
const clienteNaNota = require("../../services/financeiro/nota_entrada_cliente");
const parametrosEntrada = require('../../services/financeiro/nota_entrada_parametros');
const xmlNaNota = require("../../services/compra/xml_nota/gravacao");
const ContasPagarService = require("../../services/financeiro/contas_pagar");
const WhatsappAprovacao = require("../../services/financeiro/whatsapp_aprovacao");
const FaturamentoFotos = require("./faturamento_fotos");
const FaturamentoExclusao = require("../../services/financeiro/faturamento_exclusao");
const EstoqueMovimento = require("../../services/estoque/movimento");
const Unidades = require("../../services/estoque/unidades");
const rastreabilidadeNfe = require("../../services/financeiro/rastreabilidade_nfe");
const dadosVeiculoNfe = require("../../services/financeiro/dados_veiculo_nfe");
const composicaoNota = require("../../services/vendas/nota_saida/composicao");
const auditoria = require("../../utils/auditoria");
const db_principal = require("../../databases/sq_principal");
const { compilar, sqlComValores, ErroFiltro } = require("../../utils/filtro_avancado");
const colunasGrid = require("../../utils/colunas_grid");
const filtrosFaturamento = require("./faturamento_filtros");
const acoesFaturamento = require("./faturamento_acoes");
const filiais = require("../../utils/filiais_usuario");
const painelVendedores = require("../../services/vendas/painel_vendedores");
const RoteadorSysnf = require("../../services/fiscal/sysnf/roteador");
const ControllerSysnfNfe = require("../fiscal/sysnf_nfe");
const ControllerSysnfNfse = require("../fiscal/sysnf_nfse");
const P = () => bancoEmpresa.prefixo();

// Rótulos do log de auditoria do faturamento (cad_nf)
const LOG_NF = {
  tabela: "cad_nf",
  entidade: "Faturamento",
  rotulos: {
    filial: "Empresa", serie: "Série", numero_nf: "Número", transacao: "Transação", cli_for: "Cliente/fornecedor",
    codigo_cli_for: "Código do cliente/fornecedor", dt_saida_entrada: "Data de entrada/saída", depart: "Centro de custo",
    centro_custo: "Plano financeiro", vendedor_id: "Vendedor/comprador", total_produtos: "Total dos produtos",
    desc_prod: "Desconto", total_nf: "Total da nota", observacoes: "Observações", itens: "Itens", servicos: "Serviços", parcelas: "Parcelas",
    origem: "Origem", chave_nfe: "Chave da NF-e", emissao: "Data de emissão",
    nota_origem: "Nota de origem", credito_cliente: "Crédito do cliente",
  },
  ignorar: ["hora_saida_entrada", "data_emissao", "situacao_nfe", "val_prod_manip", "base_icms", "valor_icms", "endereco_cli_for",
    "numero_cli_for", "complemento_cli_for", "bairro_cli_for", "cidade_cli_for", "estado_cli_for", "cep_cli_for",
    "usuario_faturamento_id", "total_servicos", "desc_serv", "valor_frete", "pedido", "indicador_presenca", "frete", "transportador_id"],
};

/** GET /faturamentos/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosFaturamento.catalogo(req, res);

module.exports.index = async function (req, res) {
  try {
    await listar(req, res);
  } catch (erro) {
    console.error("Erro ao listar faturamentos:", erro);
    res.status(500).json({ message: "Erro ao listar os faturamentos." });
  }
};

async function listar(req, res) {
  // Nome do cliente/fornecedor pelo parâmetro EXIBIR_NOME_CLI_FOR_GERENC (razão social, fantasia ou os dois): ordenação "cli_for_nome"
  const modoNome = await acoesFaturamento.modoNome(req);
  const SQL_NOME_CLI_FOR = acoesFaturamento.sqlNome(modoNome);
  if (typeof req.query.offset === "undefined") {
    var offset = 0;
  } else {
    var offset = parseInt(req.query.offset);
  }
  if (typeof req.query.limit === "undefined") {
    var limit = 100;
  } else {
    var limit = parseInt(req.query.limit);
  }

  var campo = "codigo";
  var ordem = "desc";
  if (typeof req.query.ordem !== "undefined") {
    var req_ordem = JSON.parse(req.query.ordem);
    if (typeof req_ordem[0].campo !== "undefined") {
      campo = req_ordem[0].campo;
    }
    if (typeof req_ordem[0].ordem !== "undefined") {
      var ordem = req_ordem[0].ordem;
    }
  }

    var where = [];
    if (typeof req.query.texto !== "undefined" && req.query.texto != "") {
        let txt = req.query.texto;
        if (
            ['"', ",", ".", "+", "-", "*"].includes(txt.substring(txt.length - 1)) &&
            !isNaN(parseInt(txt))
        ) {
            where.push({
                [Op.and]: {
                    codigo: helper.verificarDecodificarPk(
                    txt.substring(0, txt.length - 1)
                    ),
                },
            });
        } else {
            // Cada palavra precisa aparecer na empresa, série, número, data ou no nome do fornecedor/cliente
            const termos = txt.replaceAll('"', '').split(' ').map(t => t.trim()).filter(t => t.length > 0);
            termos.forEach(t => {
                const termo = db_principal.escape(`%${t}%`);
                where.push({ [Op.and]: [Sequelize.literal(`(cad_nf.FILIAL LIKE ${termo} OR cad_nf.SERIE LIKE ${termo} OR cad_nf.NUMERO_NF LIKE ${termo}
                    OR cad_nf.DATA_SAIDA_ENTRADA LIKE ${termo}
                    OR (cad_nf.CLI_FOR = 'F' AND cad_nf.CODIGO_CLI_FOR IN (SELECT f.CODIGO FROM ${P()}_publico.cad_forn f WHERE f.RAZAO_SOCIAL LIKE ${termo} OR f.NOME_FANTASIA LIKE ${termo}))
                    OR (cad_nf.CLI_FOR = 'C' AND cad_nf.CODIGO_CLI_FOR IN (SELECT c.CODIGO FROM ${P()}_publico.cad_clie c WHERE c.NOME LIKE ${termo} OR c.APELIDO LIKE ${termo})))`)] });
            });
        }
    }
    // Filtra pelo período considerando apenas a data pura da coluna DATA_SAIDA_ENTRADA
    if (
        (typeof req.query.data_inicial !== "undefined" &&
            req.query.data_inicial != "") ||
        (typeof req.query.data_final !== "undefined" && req.query.data_final != "")
    ) {
        if (
            typeof req.query.data_inicial !== "undefined" &&
            req.query.data_inicial != ""
        ) {
            const dtInit = String(req.query.data_inicial).trim().substring(0, 10);
            where.push(
                Sequelize.where(
                    Sequelize.fn("DATE", Sequelize.col("DATA_SAIDA_ENTRADA")),
                    Op.gte,
                    dtInit
                )
            );
        }
        if (
            typeof req.query.data_final !== "undefined" &&
            req.query.data_final != ""
        ) {
            const dtEnd = String(req.query.data_final).trim().substring(0, 10);
            where.push(
                Sequelize.where(
                    Sequelize.fn("DATE", Sequelize.col("DATA_SAIDA_ENTRADA")),
                    Op.lte,
                    dtEnd
                )
            );
        }
    }

    // Visibilidade: empresas liberadas para o usuário (sempre, inclusive nos resumos dos painéis) e, na listagem,
    // sem 033.17 só as notas do próprio vendedor/comprador e as de fornecedor conforme a lista do colaborador
    const resumo = ["resumo_mensal", "resumo_diario", "resumo_vendedor", "resumo_filial", "resumo_cliente"].some((r) => req.query[r] === "S") || req.query.dashboard === "S";
    const visibilidade = await acoesFaturamento.condicao(req, "cad_nf", { completa: !resumo });
    if (visibilidade) where.push({ [Op.and]: [Sequelize.literal(`(1 = 1${visibilidade})`)] });

    // Filtra pelo código da filial na coluna FILIAL
    if (typeof req.query.filial !== "undefined" && req.query.filial !== "") {
        if (/^\d+$/.test(String(req.query.filial)) && !(await filiais.liberada(req, req.query.filial))) return res.status(403).json({ message: "Esta empresa não está liberada para você." });
        where.push({
            [Op.and]: { FILIAL: req.query.filial }
        });
    }

    // Dashboard de vendedores: permissão, vendedor e departamento conferidos aqui, não só na tela
    if (req.query.painel === "vendedores") {
        try {
            const escopo = await painelVendedores.escopo(req, { vendedor: req.query.vend1 || req.query.vendedor, filial: req.query.filial });
            where.push({ [Op.and]: painelVendedores.where({ vendedores: escopo.vendedores, filiais: null }, "VEND1", "FILIAL") });
        } catch (erro) {
            if (painelVendedores.responder(res, erro)) return;
            throw erro;
        }
    }

    // Filtra pelo vendedor na coluna VEND1 (suporta vendedor unico ou lista de vendedores)
    let vendParam = req.query.vend1 || req.query.vendedor;
    if (typeof vendParam !== "undefined" && vendParam !== "") {
        if (typeof vendParam === "string" && vendParam.includes(",")) {
            vendParam = vendParam.split(",").map(v => v.trim()).filter(Boolean);
        }
        if (Array.isArray(vendParam)) {
            where.push({
                [Op.and]: { VEND1: { [Op.in]: vendParam } }
            });
        } else {
            where.push({
                [Op.and]: { VEND1: vendParam }
            });
        }
    }

    // Filtra pelo tipo de cliente/fornecedor (ex: CLI_FOR = 'C')
    if (typeof req.query.cli_for !== "undefined" && req.query.cli_for !== "") {
        where.push({
            [Op.and]: { CLI_FOR: req.query.cli_for }
        });
    }

    // Série da nota (cad_nf.SERIE)
    if (typeof req.query.serie !== "undefined" && req.query.serie !== "") {
        where.push({ [Op.and]: { SERIE: helper.verificarDecodificarPk(req.query.serie) } });
    }
    // Situação da NF-e (cad_nf.SITUACAO_NFE): N, T, R, P, A, D, C — aceita lista separada por vírgula
    if (typeof req.query.situacao_nfe !== "undefined" && req.query.situacao_nfe !== "") {
        const situacoes = String(req.query.situacao_nfe).toUpperCase().split(",").map(v => v.trim()).filter(v => /^[NTRPADC]$/.test(v));
        where.push({ [Op.and]: { SITUACAO_NFE: { [Op.in]: situacoes.length ? situacoes : ["-"] } } });
    }

    // Entrada ou saída pela transação da nota (transacoes.ENT_SAI)
    if (req.query.ent_sai === "E" || req.query.ent_sai === "S") {
        where.push({ [Op.and]: [Sequelize.literal(`EXISTS (SELECT 1 FROM ${P()}_principal.transacoes t WHERE t.CODIGO = cad_nf.TRANSACAO AND t.FILIAL = cad_nf.FILIAL AND t.ENT_SAI = ${db_principal.escape(req.query.ent_sai)})`)] });
    }
    // Faturamentos de um fornecedor
    if (typeof req.query.fornecedor !== "undefined" && req.query.fornecedor !== "") {
        where.push({ [Op.and]: { CLI_FOR: "F", CODIGO_CLI_FOR: helper.verificarDecodificarPk(req.query.fornecedor) } });
    }
    // Faturamentos de um cliente (nota de origem da devolução e referenciadas na nota de saída manual)
    if (typeof req.query.cliente !== "undefined" && req.query.cliente !== "") {
        where.push({ [Op.and]: { CLI_FOR: "C", CODIGO_CLI_FOR: helper.verificarDecodificarPk(req.query.cliente) } });
    }

    // Filtro avançado (JSON, catálogo em ./faturamento_filtros.js)
    if (req.query.avancado) {
        try {
            const compilado = compilar(req.query.avancado, filtrosFaturamento.campos(), { permitido: await filtrosFaturamento.permitido(req) });
            if (compilado.sql) where.push({ [Op.and]: [Sequelize.literal(sqlComValores(compilado, (v) => db_principal.escape(v)))] });
        } catch (erro) {
            if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
            throw erro;
        }
    }

    // Filtra por transações com GERAR_BI (ex: 'S')
    if (typeof req.query.gerar_bi !== "undefined" && req.query.gerar_bi !== "") {
        const transacoesBi = await Transacoes.findAll({
            where: { gerar_bi: req.query.gerar_bi },
            attributes: ['codigo']
        });
        const codigosTrans = transacoesBi.map(t => t.codigo);
        where.push({
            [Op.and]: { TRANSACAO: { [Op.in]: codigosTrans } }
        });
    }
    
    // Define a fórmula de faturamento com base nos parâmetros considerar_impostos e considerar_frete
    const considerarImpostos = req.query.considerar_impostos !== 'N'; // Padrão: S
    const considerarFrete = req.query.considerar_frete !== 'N'; // Padrão: S

    let sqlFatExpr;
    if (considerarImpostos && considerarFrete) {
        sqlFatExpr = "COALESCE(TOTAL_NF, 0)";
    } else if (considerarImpostos && !considerarFrete) {
        sqlFatExpr = "(COALESCE(TOTAL_NF, 0) - COALESCE(VALOR_FRETE, 0))";
    } else if (!considerarImpostos && !considerarFrete) {
        sqlFatExpr = "COALESCE(TOTAL_PRODUTOS, 0)";
    } else { // !considerarImpostos && considerarFrete
        sqlFatExpr = "(COALESCE(TOTAL_PRODUTOS, 0) - COALESCE(VALOR_FRETE, 0))";
    }

    // Agrupa o faturamento por mês diretamente no banco de dados para os dashboards
    if (req.query.resumo_mensal === "S") {
        const faturamentosResumo = await Faturamento.findAll({
            attributes: [
                [Sequelize.fn("DATE_FORMAT", Sequelize.col("DATA_SAIDA_ENTRADA"), "%Y-%m"), "mes"],
                [Sequelize.literal(`SUM(${sqlFatExpr})`), "total_nf"],
                [Sequelize.literal(`SUM(${sqlFatExpr})`), "total_faturamento"],
                [Sequelize.fn("SUM", Sequelize.col("TOTAL_NF")), "total_nf_bruto"],
                [Sequelize.fn("SUM", Sequelize.col("VALOR_FRETE")), "valor_frete"],
                [Sequelize.fn("SUM", Sequelize.col("TOTAL_PRODUTOS")), "total_produtos"],
                [Sequelize.literal("COUNT(DISTINCT CODIGO_CLI_FOR)"), "total_clientes"]
            ],
            where: where,
            group: [Sequelize.fn("DATE_FORMAT", Sequelize.col("DATA_SAIDA_ENTRADA"), "%Y-%m")],
            raw: true
        });
        return res.json({ total: faturamentosResumo.length, data: faturamentosResumo });
    }

    // Agrupa o faturamento por dia diretamente no banco de dados para a evolução diária do mês selecionado
    if (req.query.resumo_diario === "S") {
        const faturamentosDiario = await Faturamento.findAll({
            attributes: [
                [Sequelize.fn("DATE_FORMAT", Sequelize.col("DATA_SAIDA_ENTRADA"), "%Y-%m-%d"), "dia"],
                [Sequelize.literal(`SUM(${sqlFatExpr})`), "total_nf"],
                [Sequelize.literal(`SUM(${sqlFatExpr})`), "total_faturamento"],
                [Sequelize.fn("SUM", Sequelize.col("TOTAL_NF")), "total_nf_bruto"],
                [Sequelize.fn("SUM", Sequelize.col("VALOR_FRETE")), "valor_frete"],
                [Sequelize.fn("SUM", Sequelize.col("TOTAL_PRODUTOS")), "total_produtos"]
            ],
            where: where,
            group: [Sequelize.fn("DATE_FORMAT", Sequelize.col("DATA_SAIDA_ENTRADA"), "%Y-%m-%d")],
            order: [[Sequelize.fn("DATE_FORMAT", Sequelize.col("DATA_SAIDA_ENTRADA"), "%Y-%m-%d"), "ASC"]],
            raw: true
        });
        return res.json({ total: faturamentosDiario.length, data: faturamentosDiario });
    }

    // Agrupa o faturamento por vendedor diretamente no banco de dados para os dashboards
    if (req.query.resumo_vendedor === "S") {
        const faturamentosVendedor = await Faturamento.findAll({
            attributes: [
                [Sequelize.col("VEND1"), "vendedor_id"],
                [Sequelize.literal(`SUM(${sqlFatExpr})`), "total_nf"],
                [Sequelize.literal(`SUM(${sqlFatExpr})`), "total_faturamento"],
                [Sequelize.fn("SUM", Sequelize.col("TOTAL_NF")), "total_nf_bruto"],
                [Sequelize.fn("SUM", Sequelize.col("VALOR_FRETE")), "valor_frete"],
                [Sequelize.fn("SUM", Sequelize.col("TOTAL_PRODUTOS")), "total_produtos"]
            ],
            where: where,
            group: [Sequelize.col("VEND1")],
            raw: true
        });
        return res.json({ total: faturamentosVendedor.length, data: faturamentosVendedor });
    }

    // Agrupa o faturamento por filial diretamente no banco de dados para os dashboards
    if (req.query.resumo_filial === "S") {
        const faturamentosFilial = await Faturamento.findAll({
            attributes: [
                [Sequelize.col("FILIAL"), "filial"],
                [Sequelize.literal(`SUM(${sqlFatExpr})`), "total_nf"],
                [Sequelize.literal(`SUM(${sqlFatExpr})`), "total_faturamento"],
                [Sequelize.fn("SUM", Sequelize.col("TOTAL_NF")), "total_nf_bruto"],
                [Sequelize.fn("SUM", Sequelize.col("VALOR_FRETE")), "valor_frete"],
                [Sequelize.fn("SUM", Sequelize.col("TOTAL_PRODUTOS")), "total_produtos"]
            ],
            where: where,
            group: [Sequelize.col("FILIAL")],
            raw: true
        });
        return res.json({ total: faturamentosFilial.length, data: faturamentosFilial });
    }

    // Agrupa o faturamento por cliente diretamente no banco de dados para a Curva ABC
    if (req.query.resumo_cliente === "S") {
        const faturamentosCliente = await Faturamento.findAll({
            attributes: [
                [Sequelize.col("CODIGO_CLI_FOR"), "codigo_cliente"],
                [Sequelize.fn("MAX", Sequelize.col("VEND1")), "vendedor_nf_id"],
                [Sequelize.literal(`SUM(${sqlFatExpr})`), "total_nf"],
                [Sequelize.literal(`SUM(${sqlFatExpr})`), "total_faturamento"],
                [Sequelize.fn("SUM", Sequelize.col("TOTAL_NF")), "total_nf_bruto"],
                [Sequelize.fn("SUM", Sequelize.col("VALOR_FRETE")), "valor_frete"],
                [Sequelize.fn("SUM", Sequelize.col("TOTAL_PRODUTOS")), "total_produtos"]
            ],
            where: where,
            group: [Sequelize.col("CODIGO_CLI_FOR")],
            order: [[Sequelize.literal(`SUM(${sqlFatExpr})`), "DESC"]],
            raw: true
        });

        const codigosClientes = faturamentosCliente.map(f => f.codigo_cliente).filter(Boolean);
        if (codigosClientes.length > 0) {
            // Busca informações dos clientes cadastrados em cad_clie incluindo vendedor_id
            const clientes = await Cliente.findAll({
                attributes: ['codigo', 'nome', 'apelido', 'vendedor_id'],
                where: { codigo: { [Op.in]: codigosClientes } },
                raw: true
            });
            const clienteMap = new Map(clientes.map(c => [String(c.codigo), c]));

            // Identifica todos os IDs de vendedores para buscar os nomes em lote
            const vendedorIds = [...new Set(
                faturamentosCliente.map(f => {
                    const c = clienteMap.get(String(f.codigo_cliente));
                    const vId = (c && c.vendedor_id && c.vendedor_id !== 0) ? c.vendedor_id : f.vendedor_nf_id;
                    return vId && vId !== 0 ? vId : null;
                }).filter(Boolean)
            )];

            let vendedorMap = new Map();
            if (vendedorIds.length > 0) {
                const vendedores = await Colaborador.findAll({
                    attributes: ['codigo', 'nome', 'apelido'],
                    where: { codigo: { [Op.in]: vendedorIds } },
                    raw: true
                });
                vendedorMap = new Map(vendedores.map(v => [String(v.codigo), v]));
            }

            faturamentosCliente.forEach(f => {
                const c = clienteMap.get(String(f.codigo_cliente));
                f.nome_cliente = c ? (c.nome || c.apelido || `Cliente ${f.codigo_cliente}`) : `Cliente ${f.codigo_cliente}`;
                const vId = (c && c.vendedor_id && c.vendedor_id !== 0) ? c.vendedor_id : (f.vendedor_nf_id || null);
                f.vendedor_id = vId;
                const vendObj = vId ? vendedorMap.get(String(vId)) : null;
                f.nome_vendedor = vendObj ? (vendObj.apelido || vendObj.nome || `Vendedor ${vId}`) : (vId ? `Vendedor ${vId}` : '-');
            });
        }

        return res.json({ total: faturamentosCliente.length, data: faturamentosCliente });
    }

  if (req.query.somente_total === "1") return res.json({ total: await Faturamento.count({ where }) });
  // Colunas escolhidas na grid que não são atributos da nota (devolvidas como col_<chave>)
  const catalogoColunas = filtrosFaturamento.colunas();
  const extras = req.query.colunas ? colunasGrid.colunasValidas(catalogoColunas, req.query.colunas).filter((c) => catalogoColunas[c].sql) : [];
  const direcao = String(ordem).toLowerCase() === "asc" ? "ASC" : "DESC";
  let options = {
      where: where,
      order: [[campo === "cli_for_nome" ? Sequelize.literal(SQL_NOME_CLI_FOR) : extras.includes(campo) ? Sequelize.literal(`\`col_${campo}\``) : campo, direcao]]
  };
  if (extras.length && req.query.dashboard !== 'S') options.attributes = { include: extras.map((c) => [Sequelize.literal(catalogoColunas[c].sql), `col_${c}`]) };

  if (req.query.dashboard === 'S') {
      options.attributes = ['filial', 'vendedor_id', 'dt_saida_entrada', 'total_nf', 'valor_frete', 'total_produtos'];
      options.raw = true;
  }

  if (limit != -1) {
      options.offset = offset;
      options.limit = limit;
  }

  let faturamentos = await Faturamento.findAll(options);

  // Otimizacao de alta performance para buscar series, clientes e fornecedores em lote (batching) em vez de N+1 queries
  if (faturamentos.length > 0 && req.query.dashboard !== 'S') {
    const serieCodigos = [...new Set(faturamentos.map(f => f.serie).filter(Boolean))];
    const clienteCodigos = [...new Set(faturamentos.filter(f => f.cli_for === 'C').map(f => f.codigo_cli_for).filter(Boolean))];
    const fornecedorCodigos = [...new Set(faturamentos.filter(f => f.cli_for === 'F').map(f => f.codigo_cli_for).filter(Boolean))];

    const [series, clientes, fornecedores] = await Promise.all([
      serieCodigos.length ? Serie.findAll({ where: { codigo: { [Op.in]: serieCodigos } } }) : [],
      clienteCodigos.length ? Cliente.findAll({ where: { codigo: { [Op.in]: clienteCodigos } } }) : [],
      fornecedorCodigos.length ? Fornecedor.findAll({ where: { codigo: { [Op.in]: fornecedorCodigos } } }) : []
    ]);

    const transacoesNf = await db_principal.query(
      `SELECT CODIGO AS codigo, FILIAL AS filial, NOME AS nome, ENT_SAI AS ent_sai, GERA_FINANCEIRO AS gera_financeiro
         FROM ${P()}_principal.transacoes WHERE CODIGO IN (:codigos)`,
      { type: Sequelize.QueryTypes.SELECT, replacements: { codigos: [...new Set(faturamentos.map(f => f.transacao).filter(Boolean))].concat([-1]) } }
    );
    for (const f of faturamentos) {
      const t = transacoesNf.find(x => x.codigo === f.transacao && x.filial === f.filial) || transacoesNf.find(x => x.codigo === f.transacao);
      f.dataValues.transacao_info = t ? { codigo: t.codigo, nome: t.nome, ent_sai: t.ent_sai, gera_financeiro: t.gera_financeiro } : null;
    }

    const seriesMap = new Map(series.map(s => [s.codigo, s.dataValues]));
    const clientesMap = new Map(clientes.map(c => [c.codigo, c.dataValues]));
    const fornecedoresMap = new Map(fornecedores.map(f => [f.codigo, f.dataValues]));

    for (let i = 0; i < faturamentos.length; i++) {
      if (faturamentos[i].serie && seriesMap.has(faturamentos[i].serie)) {
        faturamentos[i].dataValues.serie = seriesMap.get(faturamentos[i].serie);
      }
      if (faturamentos[i].codigo_cli_for) {
        const fo = faturamentos[i].cli_for === "F" ? fornecedoresMap.get(faturamentos[i].codigo_cli_for) : null;
        const cl = faturamentos[i].cli_for === "C" ? clientesMap.get(faturamentos[i].codigo_cli_for) : null;
        const exibir = fo ? acoesFaturamento.nomes(modoNome, fo.razao_social, fo.nome_fantasia) : cl ? acoesFaturamento.nomes(modoNome, cl.nome, cl.apelido) : null;
        faturamentos[i].dataValues.cli_for_nome = exibir ? exibir.nome || null : null;
        faturamentos[i].dataValues.cli_for_nome_secundario = exibir ? exibir.nome_secundario : "";
        if (faturamentos[i].cli_for === "C" && clientesMap.has(faturamentos[i].codigo_cli_for)) {
          faturamentos[i].dataValues.cliente = clientesMap.get(faturamentos[i].codigo_cli_for);
        } else if (faturamentos[i].cli_for === "F" && fornecedoresMap.has(faturamentos[i].codigo_cli_for)) {
          faturamentos[i].dataValues.fornecedor = fornecedoresMap.get(faturamentos[i].codigo_cli_for);
        }
      }
    }
  }

    const faturamentos_count = await Faturamento.count({ where });
    // Totais do rodapé, como o desktop: quantidade de registros com 033.22 e soma do total das notas com 033.23
    // (sem a permissão a tela mostra o item com o aviso, sem o número)
    let totais;
    if (req.query.dashboard !== 'S') {
      const P_ = acoesFaturamento.PERMISSOES;
      const [verRegistros, verValores] = await Promise.all([helper.verificarPermissao(P_.registros.codigo, req.userId), helper.verificarPermissao(P_.valores.codigo, req.userId)]);
      totais = {
        registros: verRegistros ? faturamentos_count : null,
        valores: verValores ? Math.round(Number((await Faturamento.sum('total_nf', { where })) || 0) * 100) / 100 : null,
        aviso_registros: verRegistros ? '' : acoesFaturamento.aviso('ver o total de registros', P_.registros),
        aviso_valores: verValores ? '' : acoesFaturamento.aviso('ver a soma dos valores', P_.valores),
      };
    }
    res.json({ total: faturamentos_count, data: faturamentos, ...(totais ? { totais } : {}) });

    //const faturamentos_count = faturamentos.length;
    //res.json({ total: faturamentos_count, data: faturamentos });
}

module.exports.read = async function (req, res) {
  try {
    const faturamento = await Faturamento.findOne({
      where: { codigo: helper.verificarDecodificarPk(req.params.id) },
    });

    // Nota de empresa não liberada, de outro vendedor (sem 033.17) ou de fornecedor fora da lista: 404
    if (!faturamento || !(await acoesFaturamento.visivel(req, faturamento.codigo))) {
      return res.status(404).json({ message: "Faturamento não encontrado." });
    }

    let cliente = null;
    let fornecedor = null;
    if (faturamento.codigo_cli_for) {
      if (faturamento.cli_for === "F") {
        fornecedor = await Fornecedor.findOne({ where: { codigo: faturamento.codigo_cli_for } });
      } else {
        cliente = await Cliente.findOne({ where: { codigo: faturamento.codigo_cli_for}});
      }
    }
    const extras = await detalhesDaNota(faturamento, req);

    let serie = null;
    if (faturamento.serie) {
      serie = await Serie.findOne({ where: { codigo: faturamento.serie } });
    }

    const faturamentoCompleto = {
      ...faturamento.dataValues,
      observacoes: decodificarBlob(faturamento.observacoes),
      serie: serie ? serie.dataValues : null,
      cliente: cliente ? {
        ...cliente.dataValues,
        observacoes: decodificarBlob(cliente.observacoes)
      } : null,
      fornecedor: fornecedor ? {
        ...fornecedor.dataValues,
        observacoes: decodificarBlob(fornecedor.dataValues.observacoes)
      } : null,
      ...extras
    };

    res.json(faturamentoCompleto);
  } catch (error) {
    console.error("Erro ao buscar Faturamento:", error);
    res.status(500).json({ error: "Erro interno no servidor", message: "Erro ao consultar o faturamento." });
  }
};

/**
 * Lotes/séries de cada item da nota (mvto_lotes_series TIPO F + lotes_series), na unidade do item. Só com
 * 033.14 (Consultar séries/lotes do produto do faturamento), como o desktop; sem ela os itens que têm lotes trazem
 * lotes: null e a resposta traz lotes_bloqueado com o caminho da liberação.
 */
const PERMISSAO_LOTES_NOTA = { codigo: '033.14', nome: 'Consultar séries/lotes do produto do faturamento' };
async function lotesDaNota(codigo, req) {
  const linhas = await db_principal.query(
    `SELECT mls.ITEM AS item, mls.LOTE_SERIE AS lote_serie_id, TRIM(ls.LOTE) AS lote, TRIM(ls.SERIE) AS serie,
            IF(ls.DATA_VALID > '1900-01-01', DATE_FORMAT(ls.DATA_VALID, '%Y-%m-%d'), NULL) AS validade,
            IF(ls.DATA_FABRIC > '1900-01-01', DATE_FORMAT(ls.DATA_FABRIC, '%Y-%m-%d'), NULL) AS fabricacao,
            ABS(mls.QUANTIDADE) AS quantidade
       FROM ${P()}_principal.mvto_lotes_series mls
       LEFT JOIN ${P()}_publico.lotes_series ls ON ls.CODIGO = mls.LOTE_SERIE
      WHERE mls.CHAVE_MVTO = :codigo AND mls.TIPO = 'F'
      ORDER BY mls.ITEM, mls.CODIGO`,
    { type: Sequelize.QueryTypes.SELECT, replacements: { codigo } }
  ).catch(() => []);
  if (!linhas.length) return { porItem: new Map(), bloqueado: null };
  if (req && !(await helper.verificarPermissao(PERMISSAO_LOTES_NOTA.codigo, req.userId))) {
    return {
      porItem: new Map(linhas.map((l) => [Number(l.item), null])),
      bloqueado: `Você não tem permissão para ver os lotes/séries dos itens.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO_FATURAMENTO} &gt; Marcar ${PERMISSAO_LOTES_NOTA.nome} (${PERMISSAO_LOTES_NOTA.codigo})</small>`,
    };
  }
  const porItem = new Map();
  for (const { item, ...l } of linhas) {
    const lista = porItem.get(Number(item)) || [];
    lista.push({ ...l, lote_serie_id: Number(l.lote_serie_id), quantidade: Number(l.quantidade) || 0 });
    porItem.set(Number(item), lista);
  }
  return { porItem, bloqueado: null };
}

/** Transação, itens (com os lotes/séries), parcelas (com aprovação), fotos e envios de WhatsApp da nota. */
async function detalhesDaNota(faturamento, req = null) {
  const codigo = faturamento.codigo;
  const consultar = (sql, replacements) => db_principal.query(sql, { type: Sequelize.QueryTypes.SELECT, replacements });
  const [transacao] = await consultar(
    `SELECT CODIGO AS codigo, NOME AS nome, ENT_SAI AS ent_sai, GERA_FINANCEIRO AS gera_financeiro
       FROM ${P()}_principal.transacoes WHERE CODIGO = :t ORDER BY (FILIAL = :f) DESC LIMIT 1`,
    { t: faturamento.transacao, f: faturamento.filial }
  );
  const itens = await consultar(
    // Quantidade, unidade e unitário na unidade do documento (mvto_produtos guarda a quantidade na unidade base)
    `SELECT m.CODIGO AS codigo, m.ITEM AS item, m.PRODUTO AS produto_id, p.DESCRICAO AS descricao,
            m.CFOP AS cfop, ${Unidades.sql.colunasItem('m', { unitario: 'valor_unitario' })}, m.VALOR_DESCONTO AS valor_desconto,
            m.TOTAL AS total, NULLIF(m.SETOR, 0) AS setor, TRIM(st.NOME) AS setor_nome,
            ROUND(m.CUSTO_MEDIO * IF(m.FATOR_QTDE > 0, m.FATOR_QTDE, 1), 4) AS custo
       FROM ${P()}_principal.mvto_produtos m
       LEFT JOIN ${P()}_publico.cad_prod p ON p.CODIGO = m.PRODUTO
       LEFT JOIN ${P()}_principal.setores st ON st.CODIGO = m.SETOR AND m.SETOR > 0
      WHERE m.CHAVE_MVTO = :codigo AND m.TIPO = 'F'
      ORDER BY m.ITEM, m.CODIGO`,
    { codigo }
  ).catch(async () => consultar(
    `SELECT m.ITEM AS item, m.PRODUTO AS produto_id, p.DESCRICAO AS descricao, m.CFOP AS cfop,
            ${Unidades.sql.documento('m')} AS quantidade, TRIM(m.UNIDADE) AS unidade, m.QUANTIDADE AS quantidade_base, m.TOTAL AS total
       FROM ${P()}_principal.mvto_produtos m
       LEFT JOIN ${P()}_publico.cad_prod p ON p.CODIGO = m.PRODUTO
      WHERE m.CHAVE_MVTO = :codigo AND m.TIPO = 'F' ORDER BY m.ITEM`, { codigo }));
  const lotes = await lotesDaNota(codigo, req);
  // Só na saída: rastreabilidade da NF-e, dados do veículo e composição gravados em cada item (somente consulta)
  const saida = !!transacao && String(transacao.ent_sai).toUpperCase() === 'S' && itens.length > 0;
  const rastros = saida ? await rastreabilidadeNfe.daNota(codigo).catch(() => new Map()) : new Map();
  const veiculos = saida ? await dadosVeiculoNfe.daNota(codigo).catch(() => new Map()) : new Map();
  const composicoes = saida ? await composicaoNota.daNota(codigo).catch(() => new Map()) : new Map();
  const itensDoc = itens.map((i) => ({
    ...i, ...Unidades.camposItem(i),
    ...(rastros.has(Number(i.item)) ? { rastreabilidade: rastros.get(Number(i.item)) } : {}),
    ...(veiculos.has(Number(i.item)) ? { dados_veiculo: veiculos.get(Number(i.item)) } : {}),
    ...(composicoes.has(Number(i.item)) ? { composicao: composicoes.get(Number(i.item)) } : {}),
    ...(lotes.porItem.has(Number(i.item)) ? { lotes: lotes.porItem.get(Number(i.item)) } : {}),
  }));

  // Serviços da nota (Mais ações > CFOP e custo do serviço)
  const servicos = await consultar(
    `SELECT ms.ITEM AS item, ms.SERVICO AS servico_id, TRIM(IFNULL(CONVERT(NULLIF(cs.APLICACAO, '') USING utf8mb4), CONCAT('Servico ', ms.SERVICO))) AS descricao,
            TRIM(IFNULL(ms.COMPLEMENTO, '')) AS complemento, ms.CFOP AS cfop, ms.QUANTIDADE AS quantidade, ms.VALOR_UNITARIO AS valor_unitario,
            ms.VALOR_DESCONTO AS valor_desconto, ms.TOTAL AS total, ms.CUSTO_MEDIO AS custo
       FROM ${P()}_principal.mvto_servicos ms
       LEFT JOIN ${P()}_publico.cad_serv cs ON cs.CODIGO = ms.SERVICO
      WHERE ms.CHAVE_MVTO = :codigo ORDER BY ms.ITEM`, { codigo }).catch(() => []);

  let parcelas = [];
  if (transacao && transacao.ent_sai === "S") {
    parcelas = await consultar(
      `SELECT CODIGO AS codigo, PARCELA AS parcela, DOCUMENTO AS documento, VALOR AS valor,
              DATE_FORMAT(VENCIMENTO, '%Y-%m-%d') AS vencimento, VALOR_PAGO AS valor_pago,
              IF(DATA_PGTO > '1900-01-01', DATE_FORMAT(DATA_PGTO, '%Y-%m-%d'), NULL) AS data_pagamento,
              NULLIF(AGRUP_DESTINO, 0) AS agrup_destino
         FROM ${P()}_financeiro.ct_receb WHERE CHAVE_MVTO = :codigo ORDER BY PARCELA, CODIGO`, { codigo });
  } else {
    const titulos = await consultar(
      `SELECT CODIGO AS codigo, PARCELA AS parcela, DOCUMENTO AS documento, VALOR AS valor,
              DATE_FORMAT(VENCIMENTO, '%Y-%m-%d') AS vencimento, VALOR_PAGO AS valor_pago,
              IF(DATA_PGTO > '1900-01-01', DATE_FORMAT(DATA_PGTO, '%Y-%m-%d'), NULL) AS data_pagamento,
              NULLIF(AGRUP_DESTINO, 0) AS agrup_destino
         FROM ${P()}_financeiro.ct_pagar WHERE CHAVE_MVTO = :codigo ORDER BY PARCELA, CODIGO`, { codigo });
    const complementos = await ContasPagarService.complementos(titulos.map(t => t.codigo));
    parcelas = titulos.map(t => {
      const c = complementos.get(Number(t.codigo)) || {};
      return { ...t, liberado_pagamento: c.liberado_pagamento || "N", aprovado: Boolean(c.aprovado), aprovador: c.aprovador || null, data_aprovacao: c.data_aprovacao || null };
    });
  }

  return {
    transacao_info: transacao || null,
    itens: itensDoc,
    servicos,
    ...(lotes.bloqueado ? { lotes_bloqueado: lotes.bloqueado } : {}),
    parcelas,
    fotos: await FaturamentoFotos.listar(codigo),
    whatsapp: await WhatsappAprovacao.envios(codigo),
  };
}

function decodificarBlob(valor) {
  if (!valor) return "";
  try {
    let buffer = null;
    if (Buffer.isBuffer(valor)) {
      buffer = valor;
    } else if (valor && valor.type === "Buffer" && valor.data) {
      buffer = Buffer.from(valor.data);
    }

    if (buffer) {
      let resultado = buffer.toString("latin1");
      if (resultado.includes("")) {
        const utf8Result = buffer.toString("utf8");
        if (!utf8Result.includes("")) {
          resultado = utf8Result;
        }
      }
      return resultado.replace(/\0/g, "").replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "");
    }
    return typeof valor === "string" ? valor : String(valor);
  } catch (e) {
    return String(valor);
  }
}

const PERMISSAO_NOTA_ENTRADA = '032.01'; // 032 - Nota fiscal - entrada > Acessar
const CAMINHO_PERMISSAO_NOTA_ENTRADA = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Faturamento &gt; 032 - Entradas';

/** Consultas da nota de entrada (pedidos de compra e conferência do XML): só leitura, com a permissão da nota (032.01). */
const consultaPedidoNaNota = (consulta) => async function (req, res) {
    try {
        if (!await helper.verificarPermissao(PERMISSAO_NOTA_ENTRADA, req.userId)) {
            return res.status(403).json({
                message: `Você não tem permissão para lançar notas de entrada.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO_NOTA_ENTRADA} &gt; Marcar Acessar (032.01)</small>`
            });
        }
        return res.json(await consulta(req));
    } catch (erro) {
        if (erro instanceof pedidoNaNota.ErroPedido || erro instanceof conferenciaXml.ErroXml || erro instanceof clienteNaNota.ErroCliente) return res.status(erro.status).json({ message: erro.message });
        console.error('Consulta da nota de entrada:', erro);
        return res.status(500).json({ message: 'Não foi possível consultar os dados para a nota de entrada.' });
    }
};
/** Confere o XML do fornecedor (NF-e ou NFS-e) para a nota de entrada: só leitura, com a permissão da nota (032.01). */
module.exports.conferirXml = consultaPedidoNaNota((req) => (ehNfse(req.body && req.body.xml) ? conferenciaNfse : conferenciaXml).conferir(req.body || {}, { req }));
/** Impostos do XML × regra fiscal, item a item. */
module.exports.diferencasXml = consultaPedidoNaNota((req) => diferencasXml.diferencas(req.body || {}, { req }));
module.exports.pedidosCompra = consultaPedidoNaNota(pedidoNaNota.listar);
module.exports.pedidosCompraItens = consultaPedidoNaNota(pedidoNaNota.itensParaNota);
/** Parâmetros do sistema que mudam a tela da nota de entrada e o código do produto escolhido para os itens. */
module.exports.parametrosEntrada = consultaPedidoNaNota(parametrosEntrada.regras);
module.exports.codigosEntrada = consultaPedidoNaNota(async (req) => ({ codigos: await parametrosEntrada.codigos(req) }));
/** Itens da nota de saída que o cliente está devolvendo, para a nota de entrada. */
module.exports.itensNotaOrigem = consultaPedidoNaNota(clienteNaNota.itensDaOrigem);

module.exports.create = async function (req, res) {
    try {
        // Nota de entrada (transação com ENT_SAI = 'E') exige a permissão 032.01
        if (req.body.transacao) {
            const transacao = (req.body.filial && await Transacoes.findOne({ where: { codigo: req.body.transacao, filial: req.body.filial }, attributes: ['ent_sai'] }))
                || await Transacoes.findOne({ where: { codigo: req.body.transacao }, attributes: ['ent_sai'] });
            if (transacao && transacao.ent_sai === 'E' && !await helper.verificarPermissao(PERMISSAO_NOTA_ENTRADA, req.userId)) {
                return res.status(403).json({
                    message: `Você não tem permissão para lançar notas de entrada.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO_NOTA_ENTRADA} &gt; Marcar Acessar (032.01)</small>`
                });
            }
        }

        const origemApp = String(req.body.origem || '').toUpperCase() === 'APP';
        if (origemApp) req.origemAuditoria = 'APP';

        const { nf, parcelas, itensGravados, servicosGravados, geraFinanceiro, bloqueados, avisos, tributos, custos, chave, pedidos, importacao, nfse, receber, creditoCliente, cliente, rateios } = await FaturamentoEntrada.gravar(req.body, { usuarioId: req.userId, origemApp, req });

        // Auditoria: inclusão da nota e de cada título gerado
        const plano = nf.get({ plain: true });
        await auditoria.registrar(req, {
            ...LOG_NF, registroId: nf.codigo, acao: 'I',
            depois: {
                ...plano, observacoes: decodificarBlob(plano.observacoes),
                itens: itensGravados ? `${itensGravados} item(ns)` : '', servicos: servicosGravados ? `${servicosGravados} serviço(s)` : '', parcelas: parcelas.length + receber.length ? `${parcelas.length + receber.length} parcela(s)` : '',
                origem: origemApp ? 'Aplicativo' : importacao ? 'XML do fornecedor' : nfse ? 'XML da NFS-e do prestador' : '', chave_nfe: chave, emissao: plano.data_emissao,
                nota_origem: cliente && cliente.origem ? `${String(cliente.origem.SERIE_NOME || '').trim()}-${cliente.origem.NUMERO_NF}` : '',
                credito_cliente: creditoCliente ? `${creditoCliente.tipo === 'C' ? 'Crédito' : 'Débito'} de R$ ${creditoCliente.valor.toFixed(2).replace('.', ',')}` : '',
            },
            descricao: `nº ${nf.numero_nf}`,
        });
        // Custos dos produtos alterados pela compra (é também de onde a exclusão da nota tira o custo de antes)
        for (const registro of precos.notaEntrada.auditorias(nf.codigo, nf.numero_nf, custos)) await auditoria.registrar(req, registro);
        for (const registro of pedidoNaNota.auditorias(pedidos, `recebido na nota de entrada nº ${nf.numero_nf}`)) await auditoria.registrar(req, registro);
        if (importacao) {
            // Produtos e unidades cadastrados e NCM/código de barras atualizados pelo XML do fornecedor
            for (const registro of await xmlNaNota.auditorias(importacao)) await auditoria.registrar(req, registro);
            await xmlNaNota.avisarIntegracoes(importacao);
        }
        for (const p of parcelas) {
            await auditoria.registrar(req, {
                tabela: 'ct_pagar', entidade: 'Conta a pagar', registroId: p.codigo, acao: 'I',
                rotulos: { documento: 'Documento', valor: 'Valor', vencimento: 'Vencimento', parcela: 'Parcela', liberado_pagamento: 'Pagamento aprovado', fornecedor: 'Fornecedor' },
                depois: { documento: p.documento, valor: p.valor, vencimento: p.vencimento, parcela: p.parcela, fornecedor: p.fornecedor },
                descricao: `doc. ${p.documento} - gerado pelo faturamento nº ${nf.numero_nf}`,
            });
        }

        for (const t of receber) {
            await auditoria.registrar(req, {
                tabela: 'ct_receb', entidade: 'Conta a receber', registroId: t.codigo, acao: 'I',
                rotulos: { documento: 'Documento', valor: 'Valor', vencimento: 'Vencimento', parcela: 'Parcela', cliente: 'Cliente' },
                depois: { documento: t.documento, valor: t.valor, vencimento: t.vencimento, parcela: t.parcela, cliente: t.cliente },
                descricao: `doc. ${t.documento} - gerado pelo faturamento nº ${nf.numero_nf}`,
            });
        }
        for (const registro of rateios) await auditoria.registrar(req, registro);

        // WhatsApp ao fornecedor (só lançamento do aplicativo): assíncrono, nunca derruba o lançamento
        let whatsapp = { agendado: false, motivo: origemApp ? '' : 'Lançamento não veio do aplicativo.' };
        if (origemApp) {
            if (!parcelas.length) {
                whatsapp.motivo = 'Faturamento sem parcelas em contas a pagar.';
            } else {
                try {
                    const pode = await WhatsappAprovacao.podeEnviar(nf.filial);
                    if (pode.ok) {
                        whatsapp = { agendado: true };
                        setImmediate(() => WhatsappAprovacao.enviar({ nfId: nf.codigo, empresaId: nf.filial, usuarioId: req.userId, modelo: pode.modelo }));
                    } else {
                        whatsapp.motivo = pode.motivo;
                    }
                } catch (erroWhats) {
                    console.error('WhatsApp faturamento: verificação do envio', erroWhats);
                    whatsapp.motivo = 'Não foi possível verificar a integração do WhatsApp.';
                }
            }
        }

        res.json({
            ...plano,
            numero_nf: String(nf.numero_nf),
            itens_gravados: itensGravados,
            servicos_gravados: servicosGravados,
            financeiro_gerado: geraFinanceiro && parcelas.length + receber.length > 0,
            parcelas,
            // Nota de cliente: títulos a receber e o crédito (C) ou débito (D) lançado pela transação
            contas_receber: receber,
            credito_cliente: creditoCliente,
            whatsapp,
            // Produtos que a transação bloqueou para recálculo de preço (Compras > Custos e preços > Desbloqueio de produtos)
            produtos_bloqueados: bloqueados || [],
            // Produtos com custo médio recalculado pela nota: [{ produto, descricao, custo_medio_anterior, custo_medio }]
            custos_atualizados: custos.filter((c) => c.medio).map((c) => ({
                produto: c.produto, descricao: c.descricao, custo_medio_anterior: c.antes.custo_medio, custo_medio: c.depois.custo_medio,
            })),
            // Produtos cadastrados pela importação do XML: [{ codigo, descricao }]
            produtos_criados: importacao ? importacao.criados : [],
            // Pedidos de compra recebidos na nota, com a situação em que ficaram
            pedidos_compra: (pedidos || []).map((p) => ({ pedido: p.pedido, situacao: p.depois.situacao })),
            // Avisos que não impedem a gravação: lote vencido na saída, validade diferente do lote já cadastrado e o
            // rastro da NF-e que precisa ser informado pelo SAX desktop (services/financeiro/rastreabilidade_nfe.js)
            avisos: avisos || [],
            // Tributos calculados e gravados pela API (services/fiscal/tributacao/nota.js): totais da nota com os impostos
            tributos: tributos || null,
            total_nf: Number(nf.total_nf) || 0,
        });
    } catch (error) {
        if (error instanceof FaturamentoEntrada.ErroPermissao) {
            if (error.permissao.produto) return semPermissaoProduto(res, error.acao, error.permissao);
            if (error.permissao.entrada) {
                return res.status(403).json({
                    message: `Você não tem permissão para ${error.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO_NOTA_ENTRADA} &gt; Marcar ${error.permissao.nome} (${error.permissao.codigo})</small>`,
                });
            }
            if (error.permissao.financeiro) {
                return res.status(403).json({
                    message: `Você não tem permissão para ${error.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO_FINANCEIRO} &gt; ${error.permissao.financeiro} &gt; Marcar ${error.permissao.nome} (${error.permissao.codigo})</small>`,
                });
            }
            return semPermissaoFaturamento(res, error.acao, error.permissao);
        }
        // Chave da NF-e já lançada na empresa: 409, nada gravado
        if (error instanceof FaturamentoEntrada.ErroChaveRepetida) {
            return res.status(409).json({ message: `${error.message} Nada foi gravado.`, erros: [error.message], campo: 'chave_nfe' });
        }
        if (error instanceof FaturamentoEntrada.ErroTetoGastos) {
            return res.status(403).json({ message: `${error.mensagem}<br><br>Nada foi gravado.`, erros: error.bloqueios, teto_gastos: true });
        }
        if (error instanceof FaturamentoEntrada.ErroValidacao) {
            return res.status(422).json({ message: `Corrija os dados do faturamento:<br>- ${error.erros.join('<br>- ')}`, erros: error.erros });
        }
        // Número já usado na série (numeração pela série, nota_nucleo.numeroDaSerie): 409, nada gravado
        if (error instanceof FaturamentoEntrada.ErroNumeracao) {
            return res.status(error.status || 422).json({ message: `${error.message} Nada foi gravado.`, erros: [error.message] });
        }
        if (error instanceof EstoqueMovimento.ErroEstoque) {
            return res.status(error.status).json({ message: /Nada foi gravado/.test(error.message) ? error.message : `${error.message} Nada foi gravado.`, erros: error.problemas });
        }
        const msg = String((error && error.parent && error.parent.sqlMessage) || (error && error.message) || '');
        if (/foreign key constraint fails/i.test(msg)) {
            return res.status(422).json({ message: 'Algum código informado (empresa, série, vendedor ou fornecedor) não existe no cadastro. Nada foi gravado.', erros: [msg] });
        }
        console.error("Erro ao criar faturamento:", error);
        res.status(500).json({ error: "Erro interno do servidor", message: "Erro ao gravar o faturamento. Nada foi gravado." });
    }
};

// A alteração genérica (PUT /faturamentos/:id, que gravava qualquer campo sem permissão nem auditoria) foi retirada em
// 29/11/2026: cada alteração tem a sua rota em ./faturamento_alteracoes.js.

// Cadastros > Colaboradores > Configurar Permissões > Venda e Faturamento > Faturamento > 033 - Gerenciador de faturamentos
const CAMINHO_PERMISSAO_FATURAMENTO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Faturamento &gt; 033 - Gerenciador de faturamentos';
const PERMISSAO_EXCLUIR = { E: { codigo: '033.09', nome: 'Excluir (Entrada)' }, S: { codigo: '033.04', nome: 'Excluir (Saída)' } };
const PERMISSAO_EXCLUIR_BALANCO = { codigo: '033.43', nome: 'Excluir Faturamento Lançado Anterior Ao Balanço' };
const PERMISSAO_NFE = { codigo: '033.20', nome: 'Nota Fiscal Eletrônica (NF-e)' };

function semPermissaoFaturamento(res, acao, permissao) {
  return res.status(403).json({
    message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO_FATURAMENTO} &gt; Marcar ${permissao.nome} (${permissao.codigo})</small>`,
  });
}

const CAMINHO_PERMISSAO_FINANCEIRO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro';
// Produto ou unidade cadastrados pela importação do XML
const CAMINHO_PERMISSAO_PRODUTO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Produtos &gt; 009 - Cadastro';
function semPermissaoProduto(res, acao, permissao) {
  return res.status(403).json({
    message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO_PRODUTO} &gt; Marcar ${permissao.nome} (${permissao.codigo})</small>`,
  });
}

const descricaoNota = (n) => `nº ${n.numero_nf} (empresa ${n.filial}, série ${n.serie})`;

/**
 * Exclui um ou mais faturamentos (DELETE /faturamentos/12,13), tudo ou nada: se alguma nota tiver NF-e
 * transmitida, título pago/baixado ou outro vínculo que o SAX Web não sabe desfazer, nenhuma é excluída
 * (409 com a lista em "bloqueados"). Ver services/financeiro/faturamento_exclusao.js.
 */
module.exports.delete = async function (req, res) {
  try {
    const pedidos = [...new Set(String(req.params.id || "").split(",").map((v) => Number(helper.verificarDecodificarPk(v)) || 0).filter(Boolean))];
    if (!pedidos.length) return res.status(422).json({ message: "Informe o faturamento a excluir." });
    // Notas que o usuário não vê (empresa não liberada, outro vendedor, fornecedor fora da lista) contam como não encontradas
    const ids = await acoesFaturamento.visiveis(req, pedidos);
    if (!ids.length) return res.status(404).json({ message: "Faturamento não encontrado." });

    const { notas, naoEncontradas, bloqueios, balancos } = await FaturamentoExclusao.analisar(ids);
    if (!notas.length) return res.status(404).json({ message: "Faturamento não encontrado." });

    // Permissão por tipo da nota (entrada 033.09, saída 033.04)
    for (const tipo of ["E", "S"]) {
      if (notas.some((n) => (n.ent_sai === "E" ? "E" : "S") === tipo) && !(await helper.verificarPermissao(PERMISSAO_EXCLUIR[tipo].codigo, req.userId))) {
        return semPermissaoFaturamento(res, `excluir faturamentos de ${tipo === "E" ? "entrada" : "saída"}`, PERMISSAO_EXCLUIR[tipo]);
      }
    }
    if (balancos.length && !(await helper.verificarPermissao(PERMISSAO_EXCLUIR_BALANCO.codigo, req.userId))) {
      const lista = balancos.map(({ nota, balanco }) => `${descricaoNota(nota)}: balanço ${balanco.codigo} encerrado em ${balanco.encerramento}`);
      return res.status(403).json({
        message: `Você não tem permissão para excluir faturamentos lançados antes de um balanço.<br>- ${lista.join("<br>- ")}<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO_FATURAMENTO} &gt; Marcar ${PERMISSAO_EXCLUIR_BALANCO.nome} (${PERMISSAO_EXCLUIR_BALANCO.codigo})</small>`,
        bloqueados: lista,
      });
    }

    if (bloqueios.length) {
      const bloqueados = bloqueios.map(({ nota, motivos }) => `${descricaoNota(nota)}: ${motivos.join(", ")}`);
      const nenhum = notas.length > 1 ? " Nenhum dos selecionados foi excluído." : "";
      return res.status(409).json({
        message: `Faturamento com NF-e transmitida, título pago ou outro movimento não pode ser excluído pelo MaestriaTech.${nenhum} ${bloqueados.join("; ")}`,
        bloqueados,
      });
    }

    const excluido = await FaturamentoExclusao.excluir(notas, { req });
    await FaturamentoExclusao.auditar(req, notas, { logNf: LOG_NF, descricaoNota });

    const aviso = naoEncontradas.length ? ` Não encontrado(s): ${naoEncontradas.join(", ")}.` : "";
    // Armazém (WMS): endereçamento das notas desfeito e o que não pôde ser baixado do endereço
    const armazem = (excluido && excluido.armazem) || { linhas: 0, avisos: [] };
    const avisos = [...(armazem.linhas ? [`Armazém (WMS): o endereçamento de ${armazem.linhas} item(ns) foi desfeito.`] : []), ...armazem.avisos];
    res.json({ message: `${notas.length} faturamento(s) excluído(s).${aviso}`, excluidos: notas.map((n) => n.codigo), ...(avisos.length ? { avisos } : {}) });
  } catch (erro) {
    if (EstoqueMovimento.responderErro(res, erro)) return;
    // Custo dos produtos mudou entre a conferência e a exclusão (services/precos/nota_entrada.desfazer)
    if (erro instanceof precos.notaEntrada.ErroCustoNaoDesfeito) return res.status(409).json({ message: `${erro.message} Nada foi excluído.`, bloqueados: [erro.message] });
    // Mês fiscal fechado entre a conferência e a exclusão (services/contabil/fechamento_fiscal/trava_documentos.js)
    if (erro && erro.constructor && erro.constructor.name === "ErroMesFechado") return res.status(409).json({ message: `${erro.message} Nada foi excluído.`, bloqueados: [erro.message] });
    // Crédito do cliente gerado pela nota já usado numa baixa (services/financeiro/baixa/credito.excluirDaNota)
    if (erro && erro.status && erro.constructor && erro.constructor.name === "ErroBaixa") {
      return res.status(erro.status).json({ message: `${erro.message} Nada foi excluído.`, bloqueados: Array.isArray(erro.detalhes) ? erro.detalhes : [] });
    }
    const msg = String((erro && erro.parent && erro.parent.sqlMessage) || (erro && erro.message) || "");
    if (/foreign key constraint fails/i.test(msg)) {
      const tabela = (msg.match(/`[^`]+`\.`([^`]+)`/) || [])[1];
      return res.status(409).json({ message: `O faturamento não pode ser excluído porque ainda é usado${tabela ? ` na tabela ${tabela}` : ""} do MaestriaTech desktop. Nada foi excluído.` });
    }
    console.error("Erro ao excluir faturamento:", erro);
    res.status(500).json({ message: "Erro ao excluir o faturamento. Nada foi excluído." });
  }
};

/*
 * Cancelar o faturamento de saída (decisão C1 de 20/12/2026, docs/ordem_faturamento/03_recebimentos_cancelar.md):
 * GET /faturamentos/:id/cancelar (prévia) e POST /faturamentos/:id/cancelar { justificativa } pelo serviço único
 * services/financeiro/faturamento_cancelamento.js (o mesmo do Cancelar da ordem de faturamento). Exige 033.03 -
 * Cancelar (Saída); a nota precisa estar visível ao usuário (empresa liberada...).
 */
const PERMISSAO_CANCELAR = { codigo: '033.03', nome: 'Cancelar (Saída)' };
const FaturamentoCancelamento = () => require("../../services/financeiro/faturamento_cancelamento");

async function notaParaCancelar(req, res) {
  if (!(await helper.verificarPermissao(PERMISSAO_CANCELAR.codigo, req.userId))) {
    semPermissaoFaturamento(res, "cancelar faturamentos de saída", PERMISSAO_CANCELAR);
    return null;
  }
  const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
  const [id] = codigo ? await acoesFaturamento.visiveis(req, [codigo]) : [];
  if (!id) {
    res.status(404).json({ message: "Faturamento não encontrado." });
    return null;
  }
  return id;
}

function responderCancelamento(res, erro, contexto) {
  if (erro && erro.constructor && erro.constructor.name === "ErroCancelamento") return res.status(erro.status).json({ message: erro.message, ...(erro.extra || {}) });
  if (EstoqueMovimento.responderErro(res, erro)) return;
  if (erro && erro.status && erro.constructor && erro.constructor.name === "ErroBaixa") return res.status(erro.status).json({ message: erro.message });
  console.error(`Erro ao ${contexto}:`, erro);
  return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

module.exports.previaCancelar = async function (req, res) {
  try {
    const id = await notaParaCancelar(req, res);
    if (!id) return;
    const a = await FaturamentoCancelamento().analisar(id);
    res.json({ ...a.resumo, ignorada: a.ignorada, cancela: a.pode, orgao: a.orgao.acao || null, motivos: a.motivos, justificativa: { minimo: 15, maximo: 255 } });
  } catch (erro) {
    responderCancelamento(res, erro, "montar a prévia do cancelamento");
  }
};

module.exports.cancelar = async function (req, res) {
  try {
    const id = await notaParaCancelar(req, res);
    if (!id) return;
    const r = await FaturamentoCancelamento().cancelar(id, { justificativa: (req.body || {}).justificativa, req });
    res.json({ ...r, message: r.situacao === "ja_cancelada" ? `O faturamento ${r.documento} já estava cancelado.` : `Faturamento ${r.documento} cancelado.` });
  } catch (erro) {
    responderCancelamento(res, erro, "cancelar o faturamento");
  }
};

module.exports.transmitir = async function (req, res) {
    try {
        if (!(await helper.verificarPermissao(PERMISSAO_NFE.codigo, req.userId))) {
            return semPermissaoFaturamento(res, "transmitir a NF-e", PERMISSAO_NFE);
        }
        // Empresa com o documento habilitado no SysNF (empresas.SYSNF_URL + SYSNF_TIPOS): emite por ele, com as mesmas travas e
        // auditoria das rotas /sysnf/...; as demais seguem para o serviço do desktop, como sempre.
        const codigoNota = Number(helper.verificarDecodificarPk((req.body || {}).nota_fiscal_id)) || 0;
        if (codigoNota > 0) {
            const doc = await RoteadorSysnf.documento(codigoNota);
            if (doc && doc.usa_sysnf) {
                req.params = { ...(req.params || {}), id: String(codigoNota) };
                return doc.tipo === 'nfse' ? ControllerSysnfNfse.emitir(req, res) : ControllerSysnfNfe[doc.tipo].emitir(req, res);
            }
        }
        const transmitir = await FaturamentoService.transmitir(req.body);
        res.json(transmitir);
    } catch (error) {
        console.error("Erro ao transmitir nota:", error);
        res.status(500).json({ error: "Erro interno do servidor" });
    }
};