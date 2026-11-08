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
        message: "Você não tem permissão para criar lote de montagem.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Compras &gt; Lotes de produção &gt; Marcar Novo (063.02)</small>"
      });
    }
  } else if (acao === "finalizar" || acao === "063.07") {
    const temPermissao = await helper.verificarPermissao("063.07", req.userId);
    if (!temPermissao) {
      return res.status(403).json({
        message: "Você não tem permissão para finalizar lote de montagem.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Compras &gt; Lotes de produção &gt; Marcar Finalizar lote (063.07)</small>"
      });
    }
  } else if (acao === "consultar" || acao === "listar" || acao === "index" || acao === "063.01") {
    const temPermissao = await helper.verificarPermissao("063.01", req.userId);
    if (!temPermissao) {
      return res.status(403).json({
        message: "Você não tem permissão para consultar lotes de montagem.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Compras &gt; Lotes de produção &gt; Marcar Consultar (063.01)</small>"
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

    }

    // O lote nasce aberto: a finalização (com o estoque) é feita por POST /lote_montagem/:id/efetivar
    const dados = { ...req.body, situacao: "A" };
    delete dados.data_fechamento;
    delete dados.hora_fechamento;
    const lote_montagem = await Lote_montagem.create(dados);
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

    // Finalizar movimenta o estoque: só pela rota de efetivação (rotina única de estoque)
    if (updates.situacao || updates.data_fechamento || updates.hora_fechamento) {
      return res.status(422).json({
        message: "A situação e o fechamento do lote não são alterados por esta rota: finalize o lote pelo botão Finalizar (POST /lote_montagem/:id/efetivar), que movimenta o estoque.",
      });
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
  const lote = await Lote_montagem.findOne({ where: { codigo: helper.verificarDecodificarPk(id) } }).catch(() => null);
  if (lote && lote.situacao === "F") {
    return res.status(409).json({ message: `O lote de montagem ${id} está finalizado e movimentou o estoque: não pode ser excluído.` });
  }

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

/* ------------------------------------------------------------------------------------------------------------------
 * POST /lote_montagem/:id/efetivar { composicao?: [{ item | produto, subproduto, quantidade }], itens_composicao?: [item],
 *   lotes?: [{ tipo: 'P', item, lotes } | { tipo: 'PU', item, seq, lotes }] }  (063.07)
 *
 * Efetiva (finaliza) o lote de montagem numa única transação, pela rotina única de estoque
 * (services/estoque/movimento.js), como a montagem do desktop (uGerarLoteMontagem.pas / BaixaProducao.pas):
 *   - entrada P/E de cada produto do lote (pro_lote.QTDE) no setor do lote (cad_lote.ORIGEM);
 *   - saída PU/S de cada componente: a composição gravada no lote (comp_lote, quantidade total) ou, sem ela, a
 *     engenharia do produto (com_prod) × quantidade; `composicao` substitui a composição de um item antes de gravar;
 *   - pro_lote.PRODUZIDO = QTDE, comp_lote.QTDE_MONTADA = QUANTIDADE, cad_lote fechado (SITUACAO 'F').
 * Lotes/séries (etapa 5), como o desktop (BaixaProducao.pas BaixarAntigo e SeparComp.pas):
 *   - componente que controla lote sai pelos lotes informados em `lotes` ({ item, seq, lotes }) ou, sem eles, pelos
 *     separados no lote (lotes_series_comp_lote.QTDE_SEPARADA, separação do desktop) quando somam a quantidade e têm
 *     saldo no setor (senão a tela pergunta, com os separados como sugestão); não há
 *     escolha automática (o desktop exige a separação manual de componente com lote, CadLote.pas 2324);
 *   - produto montado que controla lote entra pelos lotes informados em `lotes` ({ item, tipo: 'P', lotes }), como a
 *     distribuição do desktop (u_InsereLoteSerie com PRODUCAO);
 *   - faltando lote: 422 com lotes_necessarios [{ tipo, ent_sai, item, seq, produto, descricao, quantidade, setor, lotes }];
 *   - depois de movimentar: lotes_series_comp_lote.QTDE_MONTADA e lotes_series_lote (pela rotina de lotes).
 * Movimentos com CHAVE_MVTO = lote e LOTE_MONTAGEM_ID = lote. Saída que deixaria um setor negativo é recusada (422)
 * quando a empresa não permite estoque negativo. Lote já finalizado: 409. Nada é gravado em caso de erro.
 * ------------------------------------------------------------------------------------------------------------------ */
const dbPrincipal = require("../../databases/sq_principal");
const bancoEmpresa = require("../../utils/banco_empresa");
const auditoria = require("../../utils/auditoria");
const estoque = require("../../services/estoque/movimento");

const MSG_FINALIZAR = "Você não tem permissão para finalizar lote de montagem.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Compras &gt; Lotes de produção &gt; Marcar Finalizar lote (063.07)</small>";

class ErroLote extends Error {
  constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; }
}

async function unidadeBase(q, PUB, produto) {
  // Como o desktop: a unidade de fator 1; sem ela, a de entrada
  const [u] = await q(`SELECT ITEM, TRIM(SIGLA) SIGLA, FATOR_QTDE, FATOR_VAL FROM ${PUB}.unid_prod WHERE PRODUTO = :produto
    ORDER BY (ROUND(FATOR_QTDE, 6) = 1 AND ROUND(FATOR_VAL, 6) = 1) DESC, (PADR_ENT = 'S') DESC, ITEM LIMIT 1`, { produto });
  return u ? { itemUnid: Number(u.ITEM) || 0, unidade: u.SIGLA || "UN", fatorQtde: Number(u.FATOR_QTDE) || 1, fatorVal: Number(u.FATOR_VAL) || 1 } : { itemUnid: 0, unidade: "UN", fatorQtde: 1, fatorVal: 1 };
}

module.exports.efetivar = async function (req, res) {
  try {
    if (!(await helper.verificarPermissao("063.07", req.userId))) return res.status(403).json({ message: MSG_FINALIZAR });
    const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
    const composicao = Array.isArray(req.body && req.body.composicao) ? req.body.composicao : [];
    const PRI = bancoEmpresa.banco("principal");
    const PUB = bancoEmpresa.banco("publico");
    const p2 = (n) => String(n).padStart(2, "0");
    const d = new Date();
    const dia = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
    const hora = `${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;

    const resultado = await dbPrincipal.transaction(async (transaction) => {
      const q = (sql, replacements = {}) => dbPrincipal.query(sql, { replacements, type: "SELECT", transaction });
      const exec = (sql, replacements = {}) => dbPrincipal.query(sql, { replacements, transaction });

      const [lote] = await q(`SELECT CODIGO, SITUACAO, ORIGEM FROM ${PRI}.cad_lote WHERE CODIGO = :codigo FOR UPDATE`, { codigo });
      if (!lote) throw new ErroLote(404, `Lote de montagem ${codigo} não encontrado.`);
      if (lote.SITUACAO !== "A") throw new ErroLote(409, `O lote de montagem ${codigo} já está finalizado: o estoque já foi movimentado.`);
      const setor = Number(lote.ORIGEM) || 0;
      if (!setor) throw new ErroLote(422, "O lote de montagem não tem setor de estoque: informe o setor antes de finalizar.");

      const produtos = await q(`SELECT ITEM, PRODUTO, QTDE FROM ${PRI}.pro_lote WHERE LOTE = :codigo ORDER BY ITEM`, { codigo });
      if (!produtos.length) throw new ErroLote(422, "O lote de montagem não tem produtos.");

      // Composição informada na finalização: substitui a do item
      const porItem = new Map();
      // Itens cuja composição é substituída (mesmo que fique vazia)
      for (const item of (Array.isArray(req.body && req.body.itens_composicao) ? req.body.itens_composicao : [])) {
        const alvo = produtos.find((p) => Number(p.ITEM) === Number(item));
        if (!alvo) throw new ErroLote(422, `O item ${item} não está no lote.`);
        porItem.set(alvo.ITEM, []);
      }
      for (const c of composicao) {
        const alvo = produtos.find((p) => (c.item && Number(p.ITEM) === Number(c.item)) || (!c.item && Number(p.PRODUTO) === Number(c.produto)));
        if (!alvo) throw new ErroLote(422, `O produto ${c.produto || c.item} da composição não está no lote.`);
        const quantidade = Number(String(c.quantidade ?? "").replace(",", "."));
        if (!(Number(c.subproduto) > 0) || !(quantidade >= 0)) throw new ErroLote(422, `Componente inválido na composição do produto ${alvo.PRODUTO}.`);
        if (!porItem.has(alvo.ITEM)) porItem.set(alvo.ITEM, []);
        if (quantidade > 0) porItem.get(alvo.ITEM).push({ subproduto: Number(c.subproduto), quantidade });
      }
      for (const [item, lista] of porItem) {
        await exec(`DELETE FROM ${PRI}.comp_lote WHERE LOTE = :codigo AND ITEM = :item`, { codigo, item });
        let seq = 0;
        for (const c of lista) {
          await exec(`INSERT INTO ${PRI}.comp_lote (LOTE, ITEM, SEQ, SUBPRODUTO, QUANTIDADE, QTDE_SEPARADA, QTDE_MONTADA) VALUES (:codigo, :item, :seq, :sub, :qtd, 0, 0)`,
            { codigo, item, seq: ++seq, sub: c.subproduto, qtd: c.quantidade });
        }
      }

      // Lotes/séries: produtos que controlam, lotes informados e lotes separados no lote (desktop)
      const informados = Array.isArray(req.body && req.body.lotes) ? req.body.lotes : [];
      const informadoDe = (tipo, item, seq) => {
        const x = informados.find((l) => String(l.tipo || "PU").toUpperCase() === tipo && Number(l.item) === Number(item) && (tipo === "P" || Number(l.seq) === Number(seq)));
        return x && Array.isArray(x.lotes) && x.lotes.length ? x.lotes : null;
      };
      const separados = await q(`SELECT ITEM, SEQ, LOTE_SERIE, QTDE_SEPARADA FROM ${PRI}.lotes_series_comp_lote WHERE LOTE = :codigo AND QTDE_SEPARADA > 0 ORDER BY LOTE_SERIE`, { codigo });
      const controlaCache = new Map();
      const controla = async (produto) => {
        if (!controlaCache.has(produto)) {
          const [cp] = await q(`SELECT TRIM(DESCRICAO) DESCRICAO, CONTR_LOTE_SERIE FROM ${PUB}.cad_prod WHERE CODIGO = :produto`, { produto });
          controlaCache.set(produto, { controla: !!cp && String(cp.CONTR_LOTE_SERIE || "").toUpperCase() === "S", descricao: cp ? cp.DESCRICAO : "" });
        }
        return controlaCache.get(produto);
      };
      const pendentes = [];
      const lotesComponentes = [];
      const lotesAcabados = [];

      const movimentos = [];
      let itemPu = 0;
      for (const p of produtos) {
        const qtde = Number(p.QTDE) || 0;
        if (!(qtde > 0)) continue;
        let comps = await q(`SELECT SEQ, SUBPRODUTO, QUANTIDADE FROM ${PRI}.comp_lote WHERE LOTE = :codigo AND ITEM = :item ORDER BY SEQ`, { codigo, item: p.ITEM });
        if (!comps.length && !porItem.has(p.ITEM)) {
          // Sem composição no lote: a engenharia do produto × quantidade, gravada no lote
          const eng = await q(`SELECT SUBPRODUTO, QUANTIDADE FROM ${PUB}.com_prod WHERE PRODUTO = :produto ORDER BY SEQ`, { produto: p.PRODUTO });
          let seq = 0;
          for (const e of eng) {
            await exec(`INSERT INTO ${PRI}.comp_lote (LOTE, ITEM, SEQ, SUBPRODUTO, QUANTIDADE, QTDE_SEPARADA, QTDE_MONTADA) VALUES (:codigo, :item, :seq, :sub, :qtd, 0, 0)`,
              { codigo, item: p.ITEM, seq: ++seq, sub: e.SUBPRODUTO, qtd: Number(e.QUANTIDADE) * qtde });
          }
          comps = await q(`SELECT SEQ, SUBPRODUTO, QUANTIDADE FROM ${PRI}.comp_lote WHERE LOTE = :codigo AND ITEM = :item ORDER BY SEQ`, { codigo, item: p.ITEM });
        }
        const base = { chave: codigo, setor, dia, hora, complemento: `Lote de montagem: ${codigo}`, colunas: { LOTE_MONTAGEM_ID: codigo } };
        const movP = { ...base, ...(await unidadeBase(q, PUB, p.PRODUTO)), item: Number(p.ITEM), tipo: "P", entSai: "E", produto: Number(p.PRODUTO), quantidade: qtde, documento: { tipo: "LOTE_MONTAGEM", chave: codigo, item: Number(p.ITEM) } };
        const cP = await controla(Number(p.PRODUTO));
        if (cP.controla) {
          const lotes = informadoDe("P", p.ITEM);
          if (lotes) { movP.lotes = lotes; lotesAcabados.push({ item: Number(p.ITEM), indice: movimentos.length }); } else pendentes.push({ tipo: "acabado", ent_sai: "E", item: Number(p.ITEM), produto: Number(p.PRODUTO), descricao: cP.descricao, unidade: movP.unidade, quantidade: qtde, setor, lotes: [] });
        }
        movimentos.push(movP);
        for (const c of comps) {
          const quantidade = Number(c.QUANTIDADE) || 0;
          if (!(quantidade > 0)) continue;
          itemPu++;
          const movPu = { ...base, ...(await unidadeBase(q, PUB, c.SUBPRODUTO)), item: itemPu, tipo: "PU", entSai: "S", produto: Number(c.SUBPRODUTO), quantidade, documento: { tipo: "LOTE_MONTAGEM", chave: codigo, item: Number(p.ITEM) } };
          const cC = await controla(Number(c.SUBPRODUTO));
          if (cC.controla) {
            let lotes = informadoDe("PU", p.ITEM, c.SEQ);
            if (!lotes) {
              const sep = separados.filter((x) => Number(x.ITEM) === Number(p.ITEM) && Number(x.SEQ) === Number(c.SEQ)).map((x) => ({ lote_serie: Number(x.LOTE_SERIE), quantidade: Number(x.QTDE_SEPARADA) }));
              const soma = Math.round(sep.reduce((t, x) => t + x.quantidade, 0) * 1e7) / 1e7;
              // Separados no lote (desktop) valem quando somam a quantidade e ainda têm saldo no setor; senão a tela pergunta
              let comSaldo = sep.length > 0;
              if (sep.length) {
                const saldos = await q(`SELECT LOTE_SERIE, ESTOQUE FROM ${PRI}.lote_serie_setor WHERE SETOR = :setor AND LOTE_SERIE IN (:ids)`, { setor, ids: sep.map((x) => x.lote_serie) });
                comSaldo = sep.every((x) => { const l = saldos.find((y) => Number(y.LOTE_SERIE) === x.lote_serie); return l && Number(l.ESTOQUE) + 0.0000001 >= x.quantidade; });
              }
              if (sep.length && comSaldo && Math.abs(soma - quantidade) < 0.000001) lotes = sep;
              else pendentes.push({ tipo: "componente", ent_sai: "S", item: Number(p.ITEM), seq: Number(c.SEQ), produto: Number(c.SUBPRODUTO), descricao: cC.descricao, unidade: movPu.unidade, quantidade, setor, lotes: sep.map((x) => ({ lote_serie_id: x.lote_serie, quantidade: x.quantidade })) });
            }
            if (lotes) { movPu.lotes = lotes; lotesComponentes.push({ item: Number(p.ITEM), seq: Number(c.SEQ), lotes }); }
          }
          movimentos.push(movPu);
        }
      }
      if (!movimentos.length) throw new ErroLote(422, "Nenhum produto do lote tem quantidade a montar.");
      if (pendentes.length) {
        const partes = pendentes.map((x) => `${x.tipo === "acabado" ? "do produto montado" : "do componente"} ${x.produto} - ${x.descricao} (${x.quantidade})`);
        throw new ErroLote(422, `Para finalizar, informe os lotes/séries ${partes.join("; ")}.`, { lotes_necessarios: pendentes });
      }

      const gravados = await estoque.movimentarVarios(movimentos, { transaction, req });
      // Lotes usados dos componentes e lotes do produto montado (lotes_series_comp_lote e lotes_series_lote), pela rotina de lotes
      if (lotesComponentes.length || lotesAcabados.length) {
        await estoque.concluirLotesMontagem({
          lote: codigo,
          componentes: lotesComponentes.map((c) => ({ ...c, lotes: c.lotes.map((l) => ({ lote_serie: l.lote_serie ?? l.lote_serie_id ?? l.loteSerie, quantidade: l.quantidade })) })),
          acabados: lotesAcabados.map((a) => ({ item: a.item, lotes: gravados[a.indice].lotes || [] })),
        }, { transaction, req });
      }

      await exec(`UPDATE ${PRI}.pro_lote SET PRODUZIDO = QTDE WHERE LOTE = :codigo`, { codigo });
      await exec(`UPDATE ${PRI}.comp_lote SET QTDE_MONTADA = QUANTIDADE, QTDE_SEPARADA = 0 WHERE LOTE = :codigo`, { codigo });
      await exec(`UPDATE ${PRI}.cad_lote SET SITUACAO = 'F', DATA_FECHAMENTO = :dia, HORA_FECHAMENTO = :hora WHERE CODIGO = :codigo`, { codigo, dia, hora });
      return { movimentos, gravados };
    });

    const entradas = resultado.movimentos.filter((m) => m.tipo === "P").length;
    const saidas = resultado.movimentos.length - entradas;
    await auditoria.registrar(req, {
      tabela: "cad_lote", entidade: "Lote de montagem", registroId: codigo, acao: "A",
      rotulos: { situacao: "Situação", movimentos: "Movimentos de estoque" },
      antes: { situacao: "Aberto", movimentos: "" }, depois: { situacao: "Finalizado", movimentos: `${entradas} entrada(s) e ${saidas} saída(s)` },
      descricao: `finalização do lote ${codigo}`,
    });
    res.json({ success: true, message: `Lote de montagem ${codigo} finalizado: ${entradas} produto(s) montado(s) e ${saidas} componente(s) baixado(s) no estoque.`, entradas, saidas });
  } catch (erro) {
    if (erro instanceof ErroLote) return res.status(erro.status).json({ success: false, message: erro.message, ...erro.extra });
    if (estoque.responderErro(res, erro)) return;
    console.error("Erro ao finalizar o lote de montagem:", erro);
    res.status(500).json({ success: false, message: "Não foi possível finalizar o lote de montagem agora. Nada foi gravado." });
  }
};
