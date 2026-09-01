const Op = require("sequelize").Op;
const ContasPagar = require("../../models/financeiro/contas_pagar");
const PlanoFinanceiro = require("../../models/financeiro/plano_financeiro");
const Fornecedor = require("../../models/compra/fornecedor");
const TipoReceb = require("../../models/financeiro/tipo_recebimento.js");
const Filial = require("../../models/parametro/empresa");
const Serie = require("../../models/geral/series");
const helper = require("../../utils/helper.util");
const CentroCusto = require("../../models/financeiro/centro_custo.js");
const Projeto = require("../../models/auxiliares/projeto.js");
const Colaborador = require("../../models/vendas/colaborador.js");

module.exports.index = async function (req, res) {
  try {
    const offset =
      typeof req.query.offset === "undefined" ? 0 : parseInt(req.query.offset);
    const limit =
      typeof req.query.limit === "undefined" ? 100 : parseInt(req.query.limit);
    let campo = "codigo";
    let ordem = "desc";

    if (typeof req.query.ordem !== "undefined") {
      const req_ordem = JSON.parse(req.query.ordem);
      if (req_ordem[0].campo) campo = req_ordem[0].campo;
      if (req_ordem[0].ordem) ordem = req_ordem[0].ordem;
    }

    const where = {};

    // FILTRO DE SITUAÇÃO
    if (req.query.situacao && req.query.situacao !== "") {
        const situacao = req.query.situacao;
        
        switch(situacao) {
            case 'pendentes':
                // Filtra registros sem data de pagamento válida
                where[Op.or] = [
                    { data_pagamento: '0000-00-00' },
                    { data_pagamento: '' },
                    { data_pagamento: null },
                    { data_pagamento: '1899-12-30' },
                    { data_pagamento: { [Op.lte]: '1900-01-01' } }
                ];
                break;
                
            case 'recebidos':
                // Filtra registros com data de pagamento válida posterior a 1900-01-01
                where.data_pagamento = {
                    [Op.and]: [
                        { [Op.ne]: '0000-00-00' },
                        { [Op.ne]: '1899-12-30' },
                        { [Op.ne]: '' },
                        { [Op.ne]: null },
                        { [Op.gt]: '1900-01-01' }
                    ]
                };
                break;
                
            case 'caucao':
                // Filtra por data de caução válida
                where.caucao = {
                    [Op.and]: [
                        { [Op.ne]: '0000-00-00' },
                        { [Op.ne]: '1899-12-30' },
                        { [Op.ne]: '' },
                        { [Op.ne]: null },
                        { [Op.gt]: '1900-01-01' }
                    ]
                };
                break;
                
            case 'cartorio':
                // Filtra por data de cartório válida
                where.cartorio = {
                    [Op.and]: [
                        { [Op.ne]: '0000-00-00' },
                        { [Op.ne]: '1899-12-30' },
                        { [Op.ne]: '' },
                        { [Op.ne]: null },
                        { [Op.gt]: '1900-01-01' }
                    ]
                };
                break;
                
            case 'todos':
                // IMPORTANTE: Quando selecionar "Todos", NÃO aplica filtro de data_pagamento
                // Isso trará tanto pendentes quanto recebidos
                // Não adiciona nada ao WHERE para data_pagamento
                break;
                
            default:
                // Se não for especificado, usa filtro padrão de pendentes
                where[Op.or] = [
                    { data_pagamento: '0000-00-00' },
                    { data_pagamento: '' },
                    { data_pagamento: null },
                    { data_pagamento: '1899-12-30' },
                    { data_pagamento: { [Op.lte]: '1900-01-01' } }
                ];
        }
    } else {
        // FILTRO PADRÃO: traz apenas pendentes quando não há filtro de situação
        where[Op.or] = [
            { data_pagamento: '0000-00-00' },
            { data_pagamento: '' },
            { data_pagamento: null },
            { data_pagamento: '1899-12-30' },
            { data_pagamento: { [Op.lte]: '1900-01-01' } }
        ];
    }

    // FILTRO DE DATA INICIAL E FINAL (por tipo de data)
    if (req.query.data_inicial || req.query.data_final) {
        let campoData = "vencimento";
        if (req.query.tipo_data === "lancamento") {
            campoData = "data_lancamento";
        } else if (req.query.tipo_data === "pagamento" || req.query.tipo_data === "recebido") {
            campoData = "data_pagamento";
        }
        
        where[campoData] = {};
        if (req.query.data_inicial && req.query.data_inicial !== "") {
            where[campoData][Op.gte] = req.query.data_inicial;
        }
        if (req.query.data_final && req.query.data_final !== "") {
            where[campoData][Op.lte] = req.query.data_final;
        }
    }
    
    // OUTROS FILTROS EXISTENTES
    if (req.query.filial && req.query.filial !== "") {
        where.filial = req.query.filial;
    } else if (req.supervisor === 'N') {
        const UsuarioFilial = require("../../models/vendas/usuario_filial");
        const filiaisPermitidas = await UsuarioFilial.findAll({
            where: { id_usuario: req.userId },
            attributes: ['id_filial']
        });
        const idsFiliais = filiaisPermitidas.map(f => f.id_filial);
        where.filial = { [Op.in]: idsFiliais.length > 0 ? idsFiliais : [-1] };
    }
    if (req.query.projeto && req.query.projeto !== "") {
        where.id_projeto = req.query.projeto;
    }
    if (req.query.id_atividade && req.query.id_atividade !== "") {
        where.id_atividade = req.query.id_atividade;
    }
    if (req.query.agrup_destino && req.query.agrup_destino !== "") {
        where.agrup_destino = req.query.agrup_destino;
    }

    if (typeof req.query.texto !== "undefined" && req.query.texto != "") {
      let txt = req.query.texto;
      if (
        ['"', ",", ".", "+", "-", "*"].includes(txt.substring(txt.length - 1))
      ) {
        where.codigo = helper.verificarDecodificarPk(
          txt.substring(0, txt.length - 1)
        );
      } else {
        Object.assign(where, helper.buscaTexto(txt, ["nome"]));
      }
    }

    const queryOptions = {
      where: where,
      order: [[campo, ordem]],
    };

    if (limit !== -1) {
      queryOptions.offset = offset;
      queryOptions.limit = limit;
    }

    let contas_pagar = await ContasPagar.findAll(queryOptions);

    // Filtrar por centro_custo.total_result = 'S', se incluir_transferencias estiver ativo irá desconsiderar total_result
    if (req.query.incluir_transferencias !== "S") {
      const contasFiltradas = [];
      for (const conta of contas_pagar) {
        if (conta.centro_custo) {
          const plano = await PlanoFinanceiro.findOne({
            where: { codigo: conta.centro_custo },
          });
          // Incluir apenas se total_result for 'S' ou se não houver plano associado
          if (!plano || plano.total_result === "S") {
            contasFiltradas.push(conta);
          }
        } else {
          // Incluir contas sem centro_custo definido
          contasFiltradas.push(conta);
        }
      }
      contas_pagar = contasFiltradas;
    }

    if (contas_pagar.length > 0) {
      // Coletar todos os códigos únicos necessários para associações
      const fornecedoresCodigos = [
        ...new Set(
          contas_pagar
            .map((conta) => conta.fornecedor)
            .filter((codigo) => codigo)
        ),
      ];
      
      // Coletar códigos de filial únicos
      const filiaisCodigos = [
        ...new Set(
          contas_pagar
            .map((conta) => conta.filial)
            .filter((codigo) => codigo)
        ),
      ];

      // Buscar fornecedores
      const fornecedores = await Fornecedor.findAll({
        where: { codigo: fornecedoresCodigos },
      });

      // Buscar filiais (empresas)
      const filiais = await Filial.findAll({
        where: { codigo: filiaisCodigos },
      });

      // Criar mapa para fornecedores
      const fornecedoresMap = fornecedores.reduce((map, fornecedor) => {
        map[fornecedor.codigo] = fornecedor.toJSON();
        return map;
      }, {});

      // Criar mapa para filiais
      const filiaisMap = filiais.reduce((map, filial) => {
        map[filial.codigo] = filial.toJSON();
        return map;
      }, {});

      // Associar fornecedores e filiais às contas
      const contasCompleta = contas_pagar.map((conta) => {
        const contaJson = conta.toJSON();
        
        // Associar fornecedor
        if (conta.fornecedor && fornecedoresMap[conta.fornecedor]) {
          contaJson.fornecedor = fornecedoresMap[conta.fornecedor];
        }
        
        // Associar filial (empresa)
        if (conta.filial && filiaisMap[conta.filial]) {
          contaJson.filial = filiaisMap[conta.filial];
        }
        
        return contaJson;
      });

      const contas_pagar_count = await ContasPagar.count({ where });

      res.json({
        total: contas_pagar_count,
        data: contasCompleta,
      });
    } else {
      res.json({
        total: 0,
        data: [],
      });
    }
  } catch (error) {
    console.error("Erro ao buscar Contas Pagar:", error);
    res.status(500).json({ error: "Erro interno no servidor" });
  }
};

module.exports.read = async function (req, res) {
  try {
    const contas_pagar = await ContasPagar.findOne({
      where: { codigo: helper.verificarDecodificarPk(req.params.id) },
    });

    if (!contas_pagar) {
      return res
        .status(404)
        .json({ message: "Contas a Pagar não encontrado." });
    }

    // Converter o histórico de Buffer para string
    const contasPagarFormatado = contas_pagar.toJSON();
    
    if (contasPagarFormatado.historico) {
      if (contasPagarFormatado.historico.type === 'Buffer' && Array.isArray(contasPagarFormatado.historico.data)) {
        contasPagarFormatado.historico = Buffer.from(contasPagarFormatado.historico.data).toString('utf8');
      } else if (Buffer.isBuffer(contasPagarFormatado.historico)) {
        contasPagarFormatado.historico = contasPagarFormatado.historico.toString('utf8');
      }
    }

    let filial = null;
    if (contas_pagar.filial) {
      filial = await Filial.findOne({ where: { codigo: contas_pagar.filial } });
    }

    let fornecedor = null;
    if (contas_pagar.fornecedor) {
      fornecedor = await Fornecedor.findOne({ where: { codigo: contas_pagar.fornecedor } });
    }

    let serie = null;
    if (contas_pagar.serie) {
      serie = await Serie.findOne({ where: { codigo: contas_pagar.serie } });
    }

    let tipo_pagamento = null;
    if (contas_pagar.tipo_pagamento) {
      tipo_pagamento = await TipoReceb.findOne({ where: { codigo: contas_pagar.tipo_pagamento } });
    }

    let plano_financeiro = null;
    if (contas_pagar.centro_custo) {
      plano_financeiro = await PlanoFinanceiro.findOne({ where: { codigo: contas_pagar.centro_custo } });
    }

    let centro_custo = null;
    if (contas_pagar.depart) {
      centro_custo = await CentroCusto.findOne({ where: { codigo: contas_pagar.depart } });
    }

    let id_projeto = null;
    if (contas_pagar.id_projeto) {
      id_projeto = await Projeto.findOne({ where: { id_projeto: contas_pagar.id_projeto } });
    }

    let comprador = null;
    if (contas_pagar.comprador) {
      comprador = await Colaborador.findOne({ where: { codigo: contas_pagar.comprador }})
    }

    const contas_pagarCompleto = {
      ...contasPagarFormatado,
      filial: filial ? filial.toJSON() : null,
      fornecedor: fornecedor ? fornecedor.toJSON() : null,
      comprador: comprador ? comprador.toJSON() : null,
      serie: serie ? serie.toJSON() : null,
      tipo_pagamento: tipo_pagamento ? tipo_pagamento.toJSON() : null,
      plano_financeiro: plano_financeiro ? plano_financeiro.toJSON() : null,
      centro_custo: centro_custo ? centro_custo.toJSON() : null,
      id_projeto: id_projeto ? id_projeto.toJSON() : null,
    };

    res.json(contas_pagarCompleto);
  } catch (error) {
    console.error("Erro ao buscar Contas Pagar:", error);
    res.status(500).json({ error: "Erro interno no servidor" });
  }
};

module.exports.create = async function (req, res) {
  let data_cadastro = new Date();
  req.body.data_cadastro = data_cadastro.toISOString().split("T")[0];

  // Remover data_pagamento se for null, vazio ou '0000-00-00'
  if (req.body.data_pagamento === null || 
      req.body.data_pagamento === '' || 
      req.body.data_pagamento === '0000-00-00' ||
      req.body.data_pagamento === undefined) {
    delete req.body.data_pagamento;
  }

  if (req.body.id_projeto === "") { req.body.id_projeto = null; }
  if (req.body.depart === "") { req.body.depart = null; }

  const contas_pagar = await ContasPagar.create(req.body);
  res.json(contas_pagar);
};

module.exports.update = async function (req, res) {
  const id = req.params.id;

  const foundItem = await ContasPagar.findOne({
    where: { codigo: helper.verificarDecodificarPk(id) },
  });
  if (!foundItem) {
    res.send({
      message: `Contas Pagar ${id} não encontrado.`,
    });
  }

  if (req.body.valor_pago === 0 || req.body.valor_pago === null) {
    req.body.valor_pago = 0;
  }

  if (req.body.id_projeto === "") { req.body.id_projeto = null; }
  if (req.body.depart === "") { req.body.depart = null; }

  await foundItem
    .update(req.body)
    .then((num) => {
      if (num) {
        res.send({
          message: `Contas Pagar ${id} atualizado.`,
        });
      } else {
        res.send({
          message: `Contas Pagar ${id} não foi encontrado ou algum dado não pôde ser alterado!`,
        });
      }
    })
    .catch((err) => {
      console.error("Erro detalhado na atualização:", err);
      res.status(500).send({
        message: "Erro na atualização do Contas Pagar " + id,
        error: err.message // Adicionando a mensagem de erro para debug
      });
    });
};

module.exports.delete = async function (req, res) {
  const id = req.params.id;
  var list_ids = [];

  id.split(",").forEach(function (value) {
    list_ids.push(helper.verificarDecodificarPk(value));
  });
  await ContasPagar.destroy({ where: { codigo: { [Op.in]: list_ids } } })
    .then((num) => {
      if (num > 0) {
        res.send({
          message: `Contas Pagar(s) ${id} removido(s).`,
        });
      } else {
        res.send({
          message: `Contas Pagar(s) ${id} não encontrado(s)!`,
        });
      }
    })
    .catch((err) => {
      res.status(500).send({
        message: "Erro na remo��o do(s) Contas Pagar(s) " + id,
      });
    });
};