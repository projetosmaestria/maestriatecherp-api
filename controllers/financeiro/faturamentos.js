const Op = require("sequelize").Op;
const Faturamento = require("../../models/financeiro/faturamentos");
const Serie = require("../../models/geral/series");
const Cliente = require("../../models/geral/cliente");
const Fornecedor = require("../../models/compra/fornecedor");
const ContasPagar = require("../../models/financeiro/contas_pagar");
const VendNf = require("../../models/financeiro/vend_nf");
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
    if (
        (typeof req.query.data_inicial !== "undefined" &&
            req.query.data_inicial != "") ||
            (typeof req.query.data_final !== "undefined" && req.query.data_final != "")
        ) {
        if (
            typeof req.query.data_inicial !== "undefined" &&
            req.query.data_inicial != ""
        ) {
            where.push({
                [Op.and]: { data_cadastro: { [Op.gte]: `${req.query.data_inicial}` } },
            });
        }
        if (
            typeof req.query.data_final !== "undefined" &&
            req.query.data_final != ""
        ) {
            where.push({
                [Op.and]: { data_cadastro: { [Op.lte]: `${req.query.data_final}` } },
            });
        }
    }
    
  let faturamentos = null;
  if (limit == -1)
    faturamentos = await Faturamento.findAll({
        where: where,
        order: [[campo, ordem]],
    });
  else
    faturamentos = await Faturamento.findAll({
        where: where,
        offset: offset,
        limit: limit,
        order: [[campo, ordem]],
    });

  if (faturamentos.length > 0) {
    for (let i = 0; i < faturamentos.length; i++) {
      if (faturamentos[i].serie) {
        let serie = await Serie.findOne({
          where: { codigo: faturamentos[i].serie },
        });
        if (serie) {
          faturamentos[i].dataValues.serie = serie.dataValues;
        }
      }
      if (faturamentos[i].codigo_cli_for) {
        if (faturamentos[i].cli_for === "C") {
            let cliente = await Cliente.findOne({
                where: { codigo: faturamentos[i].codigo_cli_for },
            });
            if (cliente) {
                faturamentos[i].dataValues.cliente = cliente.dataValues;
            }
        } else if (faturamentos[i].cli_for === "F") {
            let fornecedor = await Fornecedor.findOne({
                where: { codigo: faturamentos[i].codigo_cli_for },
            });
            if (fornecedor) {
                //if (typeof req.query.texto !== "undefined" && req.query.texto != "") {
                   // if (!fornecedor.dataValues.razao_social.includes(txt))
                       // continue;
              //  }
                faturamentos[i].dataValues.fornecedor = fornecedor.dataValues;
            }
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

module.exports.create = async function (req, res) {
    try {
        let data = new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
        let hora = new Date().toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo" });
        let dataUS = helper.dateBRToUS(data);

        req.body.data_cadastro = dataUS;
        req.body.data_emissao = dataUS;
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