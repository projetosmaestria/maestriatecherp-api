const Op = require("sequelize").Op;
const Lote_montagem = require("../../models/compra/lote_montagem");
const SetorEstoque = require("../../models/compra/setor");
const Colaborador = require("../../models/vendas/colaborador");
const helper = require("../../utils/helper.util");

module.exports.index = async function (req, res) {
  try {
    if (req.supervisor !== "S") {
      const temPermissao = await helper.verificarPermissao("063.01", req.userId);
      if (!temPermissao) {
        return res.status(403).json({
          message: "Você não tem permissão para consultar lotes de montagem (063.01)."
        });
      }
    }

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

  if (req.query.lotes_ids && req.query.lotes_ids !== "") {
    const lotesIds = JSON.parse(req.query.lotes_ids);
    where.push({
        codigo: {
            [Op.in]: lotesIds
        }
    });
  }

  // Filtro por Setor de Estoque
  if (req.query.setor_estoque && req.query.setor_estoque !== "") {
    where.push({ origem: req.query.setor_estoque });
  }

  // Filtro por Responsável
  if (req.query.responsavel && req.query.responsavel !== "") {
    where.push({ responsavel: req.query.responsavel });
  }

  // Filtro por Produto (ajuste conforme sua estrutura)
  if (req.query.produto && req.query.produto !== "") {
    where.push({ produto_id: req.query.produto });
  }

  // Filtro por Data de Abertura
  if (
    req.query.data_abertura_inicial &&
    req.query.data_abertura_inicial !== ""
  ) {
    where.push({
      data_abertura: { [Op.gte]: req.query.data_abertura_inicial },
    });
  }
  if (req.query.data_abertura_final && req.query.data_abertura_final !== "") {
    where.push({ data_abertura: { [Op.lte]: req.query.data_abertura_final } });
  }

  // Filtro por Data de Fechamento
  if (
    req.query.data_fechamento_inicial &&
    req.query.data_fechamento_inicial !== ""
  ) {
    where.push({
      data_fechamento: { [Op.gte]: req.query.data_fechamento_inicial },
    });
  }
  if (
    req.query.data_fechamento_final &&
    req.query.data_fechamento_final !== ""
  ) {
    where.push({
      data_fechamento: { [Op.lte]: req.query.data_fechamento_final },
    });
  }

  if (typeof req.query.situacao !== "undefined" && req.query.situacao !== "") {
    where.push({ situacao: req.query.situacao });
  }

  if (typeof req.query.texto !== "undefined" && req.query.texto != "") {
    where.push({
      [Op.or]: {
        id: {
          [Op.like]: `%${helper.verificarDecodificarPk(req.query.texto)}%`,
        },
        descricao: { [Op.like]: `%${req.query.texto}%` },
      },
    });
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
        [Op.and]: { data_abertura: { [Op.gte]: `${req.query.data_inicial}` } },
      });
    }
    if (
      typeof req.query.data_final !== "undefined" &&
      req.query.data_final != ""
    ) {
      where.push({
        [Op.and]: { data_abertura: { [Op.lte]: `${req.query.data_final}` } },
      });
    }
  }
  if (typeof req.query.ativo !== "undefined" && req.query.ativo != "") {
    if (req.query.ativo == "S") req.query.ativo = -1;
    else if (req.query.ativo == "N") req.query.ativo = 0;
    where.push({ ativo: `${req.query.ativo}` });
  }

  let lote_montagem = null;
  if (limit == -1)
    lote_montagem = await Lote_montagem.findAll({
      where: where,
      order: [[campo, ordem]],
    });
  else
    lote_montagem = await Lote_montagem.findAll({
      where: where,
      offset: offset,
      limit: limit,
      order: [[campo, ordem]],
    });

  if (lote_montagem.length > 0) {
    for (let i = 0; i < lote_montagem.length; i++) {
      if (lote_montagem[i].usuario) {
        let usuario = await Colaborador.findOne({
          where: { codigo: lote_montagem[i].usuario },
        });
        if (usuario) {
          lote_montagem[i].dataValues.usuario = usuario.dataValues;
        }
      }
      if (lote_montagem[i].origem) {
        let setor_estoque = await SetorEstoque.findOne({
          where: { codigo: lote_montagem[i].origem },
        });
        if (setor_estoque) {
          lote_montagem[i].dataValues.setor_estoque = setor_estoque.dataValues;
        }
      }
    }
  }

  const lote_montagem_count = await Lote_montagem.count({ where });
  res.json({ total: lote_montagem_count, data: lote_montagem });
  } catch (erro) {
    console.error("Erro ao listar lotes de montagem:", erro);
    res.status(500).send({ erro });
  }
};

module.exports.read = async function (req, res) {
  try {
    const lote_montagem = await Lote_montagem.findOne({
      where: { codigo: helper.verificarDecodificarPk(req.params.id) },
    });

    if (!lote_montagem) {
      return res
        .status(404)
        .json({ message: "Lote de Montagem não encontrado." });
    }

    let setor_estoque = null;
    if (lote_montagem.origem) {
      setor_estoque = await SetorEstoque.findOne({
        where: { codigo: lote_montagem.origem },
      });
    }

    const LoteMontagemCompleto = {
      ...lote_montagem.dataValues,
      setor_estoque: setor_estoque ? setor_estoque.dataValues : null,
    };

    res.json(LoteMontagemCompleto);
  } catch (erro) {
    console.log(erro);
    res.status(500).send({ erro });
  }
};

module.exports.verificarPermissaoAcao = async function (req, res) {
  if (req.supervisor === "S") return res.json({ allowed: true });

  const acao = req.params.acao;

  if (acao === "novo" || acao === "063.02") {
    const temPermissao = await helper.verificarPermissao("063.02", req.userId);
    if (!temPermissao) {
      return res.status(403).json({
        message: "Você não tem permissão para criar lote de montagem.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Compras &gt; Lotes de produção &gt; Marcar Novo (063.02)</small>"
      });
    }
  } else if (acao === "finalizar" || acao === "063.07") {
    const temPermissao = await helper.verificarPermissao("063.07", req.userId);
    if (!temPermissao) {
      return res.status(403).json({
        message: "Você não tem permissão para finalizar lote de montagem.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Compras &gt; Lotes de produção &gt; Marcar Finalizar lote (063.07)</small>"
      });
    }
  } else if (acao === "consultar" || acao === "listar" || acao === "index" || acao === "063.01") {
    const temPermissao = await helper.verificarPermissao("063.01", req.userId);
    if (!temPermissao) {
      return res.status(403).json({
        message: "Você não tem permissão para consultar lotes de montagem.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Compras &gt; Lotes de produção &gt; Marcar Consultar (063.01)</small>"
      });
    }
  } else {
    return res.status(400).json({ message: "Ação de permissão inválida." });
  }

  return res.json({ allowed: true });
};

module.exports.create = async function (req, res) {
  try {
    if (req.supervisor !== "S") {
      const temPermissaoNovo = await helper.verificarPermissao("063.02", req.userId);
      if (!temPermissaoNovo) {
        return res.status(403).json({
          message: "Você não tem permissão para criar lote de montagem (063.02)."
        });
      }

      if (req.body.situacao === "F" || req.body.data_fechamento) {
        const temPermissaoFinalizar = await helper.verificarPermissao("063.07", req.userId);
        if (!temPermissaoFinalizar) {
          return res.status(403).json({
            message: "Você não tem permissão para finalizar lote de montagem (063.07)."
          });
        }
      }
    }

    const lote_montagem = await Lote_montagem.create(req.body);
    res.json(lote_montagem);
  } catch (erro) {
    console.error("Erro ao criar lote de montagem:", erro);
    res.status(500).send({ erro });
  }
};

module.exports.update = async function (req, res) {
  // Extrai o ID corretamente (considerando que pode vir com o JSON concatenado)
  const fullParam = req.params.id;
  let id;
  let updateData;

  // Verifica se o parâmetro contém JSON
  const jsonStart = fullParam.indexOf("{");
  if (jsonStart > -1) {
    // Separa o ID do JSON
    id = fullParam.substring(0, jsonStart);
    try {
      updateData = JSON.parse(fullParam.substring(jsonStart));
    } catch (err) {
      return res.status(400).json({
        message: "Formato de dados inválido",
        error: err.message,
      });
    }
  } else {
    // Caso normal (sem JSON no ID)
    id = fullParam;
    updateData = req.body;
  }

  try {
    const foundItem = await Lote_montagem.findOne({
      where: { codigo: helper.verificarDecodificarPk(id) },
    });

    if (!foundItem) {
      return res.status(404).json({
        message: `Lote de Montagem ${id} não encontrado.`,
      });
    }

    // Atualiza apenas os campos relevantes
    const updates = {};
    if (updateData.data_fechamento)
      updates.data_fechamento = updateData.data_fechamento;
    if (updateData.hora_fechamento)
      updates.hora_fechamento = updateData.hora_fechamento;
    if (updateData.situacao) updates.situacao = updateData.situacao;

    if (updates.situacao === "F" || updates.data_fechamento) {
      if (req.supervisor !== "S") {
        const temPermissaoFinalizar = await helper.verificarPermissao("063.07", req.userId);
        if (!temPermissaoFinalizar) {
          return res.status(403).json({
            message: "Você não tem permissão para finalizar lote de montagem (063.07)."
          });
        }
      }
    }

    await foundItem.update(updates);

    return res.status(200).json({
      success: true,
      message: `Lote de Montagem ${id} atualizado com sucesso.`,
      data: updates,
    });
  } catch (err) {
    console.error("Erro ao atualizar lote:", err);
    return res.status(500).json({
      success: false,
      message: `Erro na atualização do Lote de Montagem ${id}`,
      error: err.message,
    });
  }
};

module.exports.delete = async function (req, res) {
  const id = req.params.id;

  await Lote_montagem.destroy({
    where: { codigo: helper.verificarDecodificarPk(id) },
  })
    .then((num) => {
      if (num > 0) {
        res.send({
          message: `Lote de Montagem ${id} removido.`,
        });
      } else {
        res.send({
          message: `Lote de Montagem ${id} não encontrado!`,
        });
      }
    })
    .catch((err) => {
      res.status(500).send({
        message: "Erro na remoção do Lote de Montagem " + id,
      });
    });
};
