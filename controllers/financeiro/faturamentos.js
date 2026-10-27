const Sequelize = require("sequelize");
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

module.exports.index = async function (req, res) {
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
            where = helper.buscaTexto(txt, ["filial", "serie", "numero_nf", "data_saida_entrada"]);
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

    // Filtra pelo código da filial na coluna FILIAL
    if (typeof req.query.filial !== "undefined" && req.query.filial !== "") {
        where.push({
            [Op.and]: { FILIAL: req.query.filial }
        });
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

  let options = {
      where: where,
      order: [[campo, ordem]]
  };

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

    const seriesMap = new Map(series.map(s => [s.codigo, s.dataValues]));
    const clientesMap = new Map(clientes.map(c => [c.codigo, c.dataValues]));
    const fornecedoresMap = new Map(fornecedores.map(f => [f.codigo, f.dataValues]));

    for (let i = 0; i < faturamentos.length; i++) {
      if (faturamentos[i].serie && seriesMap.has(faturamentos[i].serie)) {
        faturamentos[i].dataValues.serie = seriesMap.get(faturamentos[i].serie);
      }
      if (faturamentos[i].codigo_cli_for) {
        if (faturamentos[i].cli_for === "C" && clientesMap.has(faturamentos[i].codigo_cli_for)) {
          faturamentos[i].dataValues.cliente = clientesMap.get(faturamentos[i].codigo_cli_for);
        } else if (faturamentos[i].cli_for === "F" && fornecedoresMap.has(faturamentos[i].codigo_cli_for)) {
          faturamentos[i].dataValues.fornecedor = fornecedoresMap.get(faturamentos[i].codigo_cli_for);
        }
      }
    }
  }

    const faturamentos_count = await Faturamento.count({ where });
    res.json({ total: faturamentos_count, data: faturamentos });

    //const faturamentos_count = faturamentos.length;
    //res.json({ total: faturamentos_count, data: faturamentos });
};

module.exports.read = async function (req, res) {
  try {
    const faturamento = await Faturamento.findOne({
      where: { codigo: helper.verificarDecodificarPk(req.params.id) },
    });

    if (!faturamento) {
      return res.status(404).json({ message: "Faturamento não encontrado." });
    }

    let cliente = null;
    if (faturamento.codigo_cli_for) {
      cliente = await Cliente.findOne({ where: { codigo: faturamento.codigo_cli_for}});
    }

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
      } : null
    };

    res.json(faturamentoCompleto);
  } catch (error) {
    console.error("Erro ao buscar Faturamento:", error);
    res.status(500).json({ error: "Erro interno no servidor" });
  }
};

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
const CAMINHO_PERMISSAO_NOTA_ENTRADA = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Faturamento &gt; 032 - Entradas';

module.exports.create = async function (req, res) {
    try {
        // Nota de entrada (transação com ENT_SAI = 'E') exige a permissão 032.01
        if (req.body.transacao) {
            const transacao = await Transacoes.findOne({ where: { codigo: req.body.transacao }, attributes: ['ent_sai'] });
            if (transacao && transacao.ent_sai === 'E' && !await helper.verificarPermissao(PERMISSAO_NOTA_ENTRADA, req.userId)) {
                return res.status(403).json({
                    message: `Você não tem permissão para lançar notas de entrada.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO_NOTA_ENTRADA} &gt; Marcar Acessar (032.01)</small>`
                });
            }
        }

        let data = new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
        let hora = new Date().toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo" });
        let dataUS = helper.dateBRToUS(data);

        req.body.data_cadastro = dataUS;
        req.body.data_emissao = dataUS;
        if (!req.body.dt_saida_entrada) {
            req.body.dt_saida_entrada = dataUS;
        } else if (typeof req.body.dt_saida_entrada === 'string' && req.body.dt_saida_entrada.includes('T')) {
            req.body.dt_saida_entrada = req.body.dt_saida_entrada.split('T')[0];
        }
        req.body.hora_saida_entrada = hora;
        req.body.situacao_nfe = 'N';

        if (req.body.base_icms == null) req.body.base_icms = 0
        if (req.body.valor_icms == null) req.body.valor_icms = 0
     
        if (req.body.cli_for == "F") {
            if (typeof req.body.codigo_cli_for !== 'undefined' && req.body.codigo_cli_for != '') {
                let fornecedor = await Fornecedor.findOne({
                    where: { codigo: req.body.codigo_cli_for },
                });
                if (fornecedor) {
                    req.body.endereco_cli_for = fornecedor.dataValues.endereco;
                    req.body.numero_cli_for = fornecedor.dataValues.numero;
                    req.body.bairro_cli_for = fornecedor.dataValues.bairro;
                    req.body.complemento_cli_for = fornecedor.dataValues.complemento;
                    req.body.cidade_cli_for = fornecedor.dataValues.cidade;
                    req.body.estado_cli_for = fornecedor.dataValues.estado;
                    req.body.cep_cli_for = fornecedor.dataValues.cep;
                }
            }
        }

        if (req.body.serie) {
          const serie = await Serie.findOne({ where: { codigo: req.body.serie } });
      
          if (serie) {
            const ultNumero = serie.ult_nf ? parseInt(serie.ult_nf) : 0;
            const novoNumero = ultNumero + 1;
        
            req.body.numero_nf = novoNumero;
        
            const faturamento = await Faturamento.create(req.body);
            faturamento.contas_pagar = req.body.contas_pagar;
            contasPagar(faturamento);
            vendNf(faturamento);
        
            await Serie.update(
              { ult_nf: novoNumero },
              { where: { codigo: req.body.serie } }
            );
        
            const faturamentoResponse = {
              ...faturamento.get({ plain: true }),
              numero_nf: faturamento.numero_nf.toString()
            };
        
            return res.json(faturamentoResponse);
          }
        }
    
        const faturamento = await Faturamento.create(req.body);
    
        const faturamentoResponse = faturamento.numero_nf 
          ? {
              ...faturamento.get({ plain: true }),
              numero_nf: faturamento.numero_nf.toString()
            }
          : faturamento;
    
        res.json(faturamentoResponse);
    
    } catch (error) {
        console.error("Erro ao criar faturamento:", error);
        res.status(500).json({ error: "Erro interno do servidor" });
    }
};

module.exports.update = async function (req, res) {
  const id = req.params.id;

  const foundItem = await Faturamento.findOne({
    where: { codigo: helper.verificarDecodificarPk(id) },
  });
  if (!foundItem) {
    res.send({
      message: `Faturamento ${id} não encontrado.`,
    });
  }

  await foundItem
    .update(req.body)
    .then((num) => {
      if (num) {
        res.send({
          message: `Faturamento ${id} atualizado.`,
        });
      } else {
        res.send({
          message: `Faturamento ${id} n�o foi encontrado ou algum dado n�o p�de ser alterado!`,
        });
      }
    })
    .catch((err) => {
      res.status(500).send({
        message: "Erro na atualiza��o do Faturamento " + id,
      });
    });
};

module.exports.delete = async function (req, res) {
  const id = req.params.id;
  var list_ids = [];

  id.split(",").forEach(function (value) {
    list_ids.push(helper.verificarDecodificarPk(value));
  });
  await Faturamento.destroy({ where: { codigo: { [Op.in]: list_ids } } })
    .then((num) => {
      if (num > 0) {
        res.send({
          message: `Faturamento(s) ${id} removido(s).`,
        });
      } else {
        res.send({
          message: `Faturamento(s) ${id} não encontrado(s)!`,
        });
      }
    })
    .catch((err) => {
      res.status(500).send({
        message: "Erro na remo��o do(s) Faturamento(s) " + id,
      });
    });
};

async function contasPagar(faturamento) {
    if (faturamento.contas_pagar != null) {

        let max_parcela = 0
        for (let i = 0; i < faturamento.contas_pagar.length; i++) {
            faturamento.contas_pagar[i].chave_mvto = faturamento.codigo;
            faturamento.contas_pagar[i].documento = faturamento.contas_pagar[i].documento + faturamento.numero_nf + "/" + ("00" + (i + 1)).slice(-2) + "-" + ("00" + faturamento.contas_pagar.length).slice(-2);
            if (faturamento.contas_pagar[i].juros == undefined) { faturamento.contas_pagar[i].juros = 0 }
            if (faturamento.contas_pagar[i].desconto == undefined) { faturamento.contas_pagar[i].desconto = 0 }
            if (faturamento.contas_pagar[i].parcial == undefined) { faturamento.contas_pagar[i].parcial = "N" }
            if (faturamento.contas_pagar[i].id_projeto === "") { faturamento.contas_pagar[i].id_projeto = null }
            if (faturamento.contas_pagar[i].depart === "") { faturamento.contas_pagar[i].depart = null }
            if (!faturamento.contas_pagar[i].data_lancamento) {
                let data = new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
                faturamento.contas_pagar[i].data_lancamento = helper.dateBRToUS(data);
            } else if (typeof faturamento.contas_pagar[i].data_lancamento === 'string' && faturamento.contas_pagar[i].data_lancamento.includes('T')) {
                faturamento.contas_pagar[i].data_lancamento = faturamento.contas_pagar[i].data_lancamento.split('T')[0];
            }
            if (typeof faturamento.contas_pagar[i].vencimento === 'string' && faturamento.contas_pagar[i].vencimento.includes('T')) {
                faturamento.contas_pagar[i].vencimento = faturamento.contas_pagar[i].vencimento.split('T')[0];
            }

            let item = await ContasPagar.findOne({
                where: {
                    chave_mvto: faturamento.contas_pagar[i].chave_mvto,
                    parcela: faturamento.contas_pagar[i].parcela,
                }
            })
            if (item == null) {
                itemSalvo = await ContasPagar.create(faturamento.contas_pagar[i])
            } else {
                itemSalvo = await item.update(faturamento.contas_pagar[i])
            }

            if (max_parcela < itemSalvo.parcela) {
                max_parcela = itemSalvo.parcela
            }
        }

        await ContasPagar.destroy({ where: { chave_mvto: faturamento.codigo, parcela: { [Op.gt]: max_parcela } } })
    }
}

async function vendNf(faturamento) {
    if (faturamento.vendedor_id != null) {
        let vend_nf = {
            cod_nf: faturamento.codigo,
            vendedor: faturamento.vendedor_id,
            seq: 1
        }
        await VendNf.create(vend_nf);
    }
}

module.exports.transmitir = async function (req, res) {
    try {
        const transmitir = await FaturamentoService.transmitir(req.body);
        res.json(transmitir);
    } catch (error) {
        console.error("Erro ao transmitir nota:", error);
        res.status(500).json({ error: "Erro interno do servidor" });
    }
};