const { Sequelize, Op } = require("sequelize");
const ContasReceber = require("../../models/financeiro/contas_receber");
const PlanoFinanceiro = require("../../models/financeiro/plano_financeiro");
const Serie = require("../../models/geral/series");
const Cliente = require("../../models/geral/cliente");
const helper = require("../../utils/helper.util");
const filiais = require("../../utils/filiais_usuario");
const Filial = require("../../models/parametro/empresa");
const Vendedor = require("../../models/vendas/colaborador.js");
const Conta = require("../../models/financeiro/contas_movimento.js");
const TipoReceb = require("../../models/financeiro/tipo_recebimento.js");
const CentroCusto = require("../../models/financeiro/centro_custo.js");
const Projeto = require("../../models/auxiliares/projeto.js");
const Faturamentos = require("../../models/financeiro/faturamentos.js");

// Códigos de permissão em `permissoes_funcoes` (catálogo) / concedidos via `permissoes.OPCOES`:
// 102.01 = acesso básico aos recebimentos (obrigatório para não-supervisor ver qualquer título)
// 102.14 = "Ver recebimentos de outros vend." (acesso a todos os vendedores)
// 142.04 = "Não Permite Visualizar Títulos Já Baixados"
const PERMISSAO_ACESSO_RECEBIMENTOS = '102.01';
const PERMISSAO_VER_TODOS_VENDEDORES = '102.14';
const PERMISSAO_OCULTAR_BAIXADOS = '142.04';

function condicaoTituloPendente() {
    return [
        { data_pagamento: '0000-00-00' },
        { data_pagamento: '' },
        { data_pagamento: null },
        { data_pagamento: '1899-12-30' },
        { data_pagamento: { [Op.lte]: '1900-01-01' } }
    ];
}

function isTituloBaixado(dataPagamento) {
    if (!dataPagamento) return false;
    const data = new Date(dataPagamento);
    if (isNaN(data.getTime())) return false;
    return data > new Date('1900-01-01');
}

// Regra de acesso aos títulos de recebimento:
// 1) supervisor sempre tem acesso total, sem nenhuma restrição;
// 2) demais usuários só acessam recebimentos se tiverem a permissão 102.01;
//    sem as próximas permissões (102.14), ficam restritos aos títulos em que são o vendedor;
// 3) com a permissão 102.14, acessam os títulos de todos os vendedores;
// 4) com a permissão 142.04, títulos já baixados nunca são retornados.
async function acessoRecebimentos(req) {
    if (req.supervisor === "S") {
        return { permitido: true, restritoAoProprio: false, ocultarBaixados: false };
    }

    const temAcessoBase = await helper.verificarPermissao(PERMISSAO_ACESSO_RECEBIMENTOS, req.userId);
    if (!temAcessoBase) {
        return { permitido: false, restritoAoProprio: true, ocultarBaixados: false };
    }

    const temAcessoTodosVendedores = await helper.verificarPermissao(PERMISSAO_VER_TODOS_VENDEDORES, req.userId);
    const ocultarBaixados = await helper.verificarPermissao(PERMISSAO_OCULTAR_BAIXADOS, req.userId);

    return {
        permitido: true,
        restritoAoProprio: !temAcessoTodosVendedores,
        ocultarBaixados
    };
}

module.exports.verificarPermissaoAcao = async function (req, res) {
    if (req.supervisor === "S") return res.json({ allowed: true });
    
    const acao = req.params.acao;
    
    if (acao === 'novo') {
        const temPermissao = await helper.verificarPermissao("102.02", req.userId);
        if (!temPermissao) return res.status(403).json({ message: "Você não tem permissão para cadastrar.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Recebimentos &gt; Lançamentos/baixas &gt; 102 - Geral &gt; Marcar Novo</small>" });
    } else if (acao === 'editar') {
        const temPermissaoEditar = await helper.verificarPermissao('102.03', req.userId);
        if (!temPermissaoEditar) return res.status(403).json({ message: "Você não tem permissão para editar.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Recebimentos &gt; Lançamentos/baixas &gt; 102 - Geral &gt; Marcar Alterar</small>" });
    } else if (acao === 'baixar') {
        const temPermissaoBaixa = await helper.verificarPermissao('102.08', req.userId);
        if (!temPermissaoBaixa) return res.status(403).json({ message: "Você não tem permissão para baixar.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Recebimentos &gt; Lançamentos/baixas &gt; 102 - Geral &gt; Marcar Editar/Baixar</small>" });
    }
    
    return res.json({ allowed: true });
};

module.exports.index = async function (req, res) {
    try {
        const { Op } = require('sequelize');
        const offset = typeof req.query.offset === "undefined" ? 0 : parseInt(req.query.offset);
        const limit = typeof req.query.limit === "undefined" ? 100 : parseInt(req.query.limit);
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
                    where[Op.or] = condicaoTituloPendente();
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
                    where[Op.or] = condicaoTituloPendente();
            }
        } else {
            // FILTRO PADRÃO: traz apenas pendentes quando não há filtro de situação
            where[Op.or] = condicaoTituloPendente();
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
        // Empresas liberadas ao usuário (Colaboradores > Liberação de filial); supervisor e acesso restrito veem todas.
        // A empresa pedida no filtro também precisa estar liberada.
        if (req.query.filial && req.query.filial !== "") {
            if (!(await filiais.liberada(req, req.query.filial))) {
                return res.status(403).json({ message: "Esta empresa não está liberada para você (Parâmetros &gt; Colaboradores &gt; Liberação de filial)." });
            }
            where.filial = req.query.filial;
        } else {
            Object.assign(where, await filiais.where(req, 'filial'));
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
        if (req.query.agrupamento === "gerado") {
            where[Op.and] = (where[Op.and] || []).concat([
                {
                    [Op.or]: [
                        { agrup_destino: 0 },
                        { agrup_destino: null }
                    ]
                },
                {
                    [Op.or]: [
                        { agrup_origem: 0 },
                        { agrup_origem: null }
                    ]
                }
            ]);
        } else if (req.query.agrupamento === "originadores") {
            where[Op.and] = (where[Op.and] || []).concat([
                {
                    [Op.or]: [
                        { agrup_destino: { [Op.gt]: 0 } },
                        { agrup_origem: { [Op.gt]: 0 } }
                    ]
                }
            ]);
        }
        if (req.query.competencia && req.query.competencia !== "") {
            where.competencia = req.query.competencia;
        }
        if (req.query.plano_financeiro && req.query.plano_financeiro !== "") {
            where.plano_financeiro = req.query.plano_financeiro;
        }
        if (req.query.tipo_recebimento && req.query.tipo_recebimento !== "") {
            where.tipo_recebimento = req.query.tipo_recebimento;
        }
        if (req.query.cliente && req.query.cliente !== "") {
            where.cliente = helper.verificarDecodificarPk(req.query.cliente);
        }
        if (req.query.vendedor && req.query.vendedor !== "") {
            where.vendedor = req.query.vendedor;
        }

        // PERMISSÕES: aplicadas por último para não serem contornáveis pelos filtros acima
        const acesso = await acessoRecebimentos(req);
        if (!acesso.permitido) {
            return res.status(403).json({ message: "Acesso negado aos recebimentos." });
        }
        if (acesso.restritoAoProprio) {
            where.vendedor = String(req.userId);
        }
        if (acesso.ocultarBaixados) {
            where[Op.and] = (where[Op.and] || []).concat([{ [Op.or]: condicaoTituloPendente() }]);
        }

        // FILTRO DE TEXTO (busca)
        if (typeof req.query.texto !== "undefined" && req.query.texto != "") {
            let txt = req.query.texto;
            if (['"', ",", ".", "+", "-", "*"].includes(txt.substring(txt.length - 1))) {
                where.codigo = helper.verificarDecodificarPk(txt.substring(0, txt.length - 1));
            } else {
                let orConditions = [
                    { documento: { [Op.like]: `%${txt}%` } }
                ];
                
                if (/^\d+$/.test(txt)) {
                    // Para evitar erro de "Truncated incorrect DOUBLE value" no MySQL,
                    // num_bloqueto (que é INTEGER) deve ser comparado exatamente ou buscar convertendo pra texto:
                    orConditions.push(
                        Sequelize.where(Sequelize.literal('CAST(`NUM_BLOQUETO` AS CHAR)'), { [Op.like]: `%${txt}%` })
                    );
                }
                
                where[Op.and] = (where[Op.and] || []).concat([{ [Op.or]: orConditions }]);
            }
        }
        
        // Buscar contas a receber
        const queryOptions = {
            where: where,
            order: [[campo, ordem]]
        };
        
        if (limit !== -1) {
            queryOptions.offset = offset;
            queryOptions.limit = limit;
        }
        
        // Primeiro, buscar os dados das contas
        let contas_receber = await ContasReceber.findAll(queryOptions);

        
        if (contas_receber.length > 0) {
            contas_receber.slice(0, 10).forEach((conta, index) => {
            });
        }

        // Filtrar por centro_custo.total_result = 'S', se incluir_transferencias estiver ativo irá desconsiderar total_result
        if (req.query.incluir_transferencias !== "S") {
            const contasFiltradas = [];
            for (const conta of contas_receber) {
                if (conta.centro_custo) {
                    const plano = await PlanoFinanceiro.findOne({
                        where: { codigo: conta.centro_custo }
                    });
                    if (!plano || plano.total_result === 'S') {
                        contasFiltradas.push(conta);
                    }
                } else {
                    contasFiltradas.push(conta);
                }
            }
            contas_receber = contasFiltradas;
        }

        // Buscar informações dos clientes
        const clientesCodigos = [...new Set(contas_receber.map(conta => conta.cliente).filter(codigo => codigo))];
        const clientes = await Cliente.findAll({ 
            where: { codigo: clientesCodigos },
            attributes: ['codigo', 'nome']
        });
        
        const clientesMap = clientes.reduce((map, cliente) => {
            map[cliente.codigo] = cliente.toJSON();
            return map;
        }, {});

        const filialCodigo = [...new Set(contas_receber.map(conta => conta.filial).filter(codigo => codigo))];
        const filial = await Filial.findAll({
          where: {codigo: filialCodigo },
          attributes: ['codigo', 'nome_reduz']
        })

        const filialMap = filial.reduce((map, filial) => {
          map[filial.codigo] = filial.toJSON();
          return map;
        }, {}); 

        // Processar os dados
        const contasFormatadas = contas_receber.map(conta => {
            const contaJSON = conta.toJSON ? conta.toJSON() : conta;
            const clienteInfo = contaJSON.cliente ? clientesMap[contaJSON.cliente] : null;
            const filialInfo = contaJSON.filial ? filialMap[contaJSON.filial] : null;
            
            return {
                codigo: contaJSON.codigo,
                filial: filialInfo ? {
                  codigo: filialInfo.codigo,
                  nome_reduz: filialInfo.nome_reduz
                } : { codigo: contaJSON.filial, nome_reduz: ''},
                documento: contaJSON.documento,
                num_bloqueto: contaJSON.num_bloqueto,
                cliente: clienteInfo ? {
                    codigo: clienteInfo.codigo,
                    nome: clienteInfo.nome
                } : { codigo: contaJSON.cliente, nome: '' },
                cliente_codigo: clienteInfo ? clienteInfo.codigo : contaJSON.cliente,
                cliente_nome: clienteInfo ? clienteInfo.nome : '',
                valor: contaJSON.valor,
                valor_pago: contaJSON.valor_pago,
                vencimento: contaJSON.vencimento,
                data_lancamento: contaJSON.data_lancamento,
                data_pagamento: contaJSON.data_pagamento,
                caucao: contaJSON.caucao,
                cartorio: contaJSON.cartorio,
                centro_custo: contaJSON.centro_custo,
                plano_financeiro: contaJSON.plano_financeiro,
                id_atividade: contaJSON.id_atividade,
                serie: contaJSON.serie
            };
        });

        // Contar total de registros
        const totalCount = await ContasReceber.count({ where: where });

        res.json({
            total: totalCount,
            data: contasFormatadas,
        });
    } catch (error) {
        console.error("Erro ao buscar Contas a Receber:", error);
        res.status(500).json({ error: "Erro interno no servidor" });
    }
};

module.exports.read = async function (req, res) {
  try {
    const contas_receber = await ContasReceber.findOne({
      where: { codigo: helper.verificarDecodificarPk(req.params.id) },
    });

    // Título de empresa não liberada ao usuário responde como não encontrado
    if (!contas_receber || !(await filiais.liberada(req, contas_receber.filial))) {
      return res
        .status(404)
        .json({ message: "Contas a Receber não encontrado." });
    }

    const acesso = await acessoRecebimentos(req);
    if (!acesso.permitido) {
      return res.status(403).json({ message: "Acesso negado aos recebimentos." });
    }
    if (acesso.restritoAoProprio && String(contas_receber.vendedor) !== String(req.userId)) {
      return res.status(403).json({ message: "Acesso negado a este registro." });
    }
    if (acesso.ocultarBaixados && isTituloBaixado(contas_receber.data_pagamento)) {
      return res.status(403).json({ message: "Acesso negado a este registro." });
    }

    // Converter o histórico de Buffer para string
    const contasReceberFormatado = contas_receber.toJSON();
    
    if (contasReceberFormatado.historico) {
      if (contasReceberFormatado.historico.type === 'Buffer' && Array.isArray(contasReceberFormatado.historico.data)) {
        contasReceberFormatado.historico = Buffer.from(contasReceberFormatado.historico.data).toString('utf8');
      } else if (Buffer.isBuffer(contasReceberFormatado.historico)) {
        contasReceberFormatado.historico = contasReceberFormatado.historico.toString('utf8');
      }
    }

    let filial = null;
    if (contas_receber.filial) {
      filial = await Filial.findOne({ where: { codigo: contas_receber.filial } });
    }

    let cliente = null;
    if (contas_receber.cliente) {
      cliente = await Cliente.findOne({ where: { codigo: contas_receber.cliente } });
    }

    let vendedor = null;
    if (contas_receber.vendedor) {
      vendedor = await Vendedor.findOne({ where: { codigo: contas_receber.vendedor } });
    }

    let serie = null;
    if (contas_receber.serie) {
      serie = await Serie.findOne({ where: { codigo: contas_receber.serie } });
    }

    let tipo_recebimento = null;
    if (contas_receber.tipo_recebimento) {
      tipo_recebimento = await TipoReceb.findOne({ where: { codigo: contas_receber.tipo_recebimento } });
    }

    let plano_financeiro = null;
    if (contas_receber.plano_financeiro) {
      plano_financeiro = await PlanoFinanceiro.findOne({ where: { codigo: contas_receber.plano_financeiro } });
    }

    let centro_custo = null;
    if (contas_receber.centro_custo) {
      centro_custo = await CentroCusto.findOne({ where: { codigo: contas_receber.centro_custo } });
    }

    let id_projeto = null;
    if (contas_receber.id_projeto) {
      id_projeto = await Projeto.findOne({ where: { id_projeto: contas_receber.id_projeto } });
    }

    let chave_mvto = null;
    let serieFaturamento = null;
    if (contas_receber.chave_mvto) {
      chave_mvto = await Faturamentos.findOne({
        where: { codigo: contas_receber.chave_mvto }
      });
      if (chave_mvto && chave_mvto.serie) {
        serieFaturamento = await Serie.findOne({
          where: { codigo: chave_mvto.serie }
        });
      }
    }

    const contas_receberCompleto = {
      ...contasReceberFormatado,
      filial: filial ? filial.toJSON() : null,
      cliente: cliente ? cliente.toJSON() : null,
      vendedor: vendedor ? vendedor.toJSON() : null,
      serie: serie ? serie.toJSON() : null,
      tipo_recebimento: tipo_recebimento ? tipo_recebimento.toJSON() : null,
      plano_financeiro: plano_financeiro ? plano_financeiro.toJSON() : null,
      centro_custo: centro_custo ? centro_custo.toJSON() : null,
      id_projeto: id_projeto ? id_projeto.toJSON() : null,
      chave_mvto: chave_mvto ? {
        ...chave_mvto.toJSON(),
        serie: serieFaturamento ? serieFaturamento.toJSON() : null
      } : null,
    };

    res.json(contas_receberCompleto);
  } catch (error) {
    console.error("Erro ao buscar Contas Receber:", error);
    res.status(500).json({ error: "Erro interno no servidor" });
  }
};

module.exports.create = async function (req, res) {
  try {
    if (req.supervisor !== "S") {
      const temPermissao = await helper.verificarPermissao("102.02", req.userId);
      if (!temPermissao) return res.status(403).json({ message: "Você não tem permissão para cadastrar.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Recebimentos &gt; Lançamentos/baixas &gt; 102 - Geral &gt; Marcar Novo</small>" });
    }

    let data_cadastro = new Date();
    req.body.data_cadastro = data_cadastro.toISOString().split("T")[0];
    
    // Remover data_pagamento se for null, vazio ou '0000-00-00'
    if (req.body.data_pagamento === null || 
        req.body.data_pagamento === '' || 
        req.body.data_pagamento === '0000-00-00' ||
        req.body.data_pagamento === undefined) {
      delete req.body.data_pagamento;
    }
    
    // Também remover valor_pago se for 0 e você quer usar o default
    if (req.body.valor_pago === 0 || req.body.valor_pago === null) {
      delete req.body.valor_pago;
    }
    
    const contas_receber = await ContasReceber.create(req.body);
    res.json(contas_receber);
  } catch (error) {
    console.error("Erro ao criar conta a receber:", error);
    res.status(400).json({ 
      error: error.message,
      details: "Verifique os dados enviados, especialmente campos de data."
    });
  }
};

module.exports.update = async function (req, res) {
  const id = req.params.id;

  const foundItem = await ContasReceber.findOne({
    where: { codigo: helper.verificarDecodificarPk(id) },
  });
  if (!foundItem || !(await filiais.liberada(req, foundItem.filial))) {
    return res.send({
      message: `Contas Receber ${id} não encontrado.`,
    });
  }

  const acesso = await acessoRecebimentos(req);
  if (!acesso.permitido) {
    return res.status(403).json({ message: "Acesso negado aos recebimentos." });
  }
  if (acesso.restritoAoProprio && String(foundItem.vendedor) !== String(req.userId)) {
    return res.status(403).json({ message: "Acesso negado a este registro." });
  }

  // CORREÇÃO: Se valor_pago for 0, também podemos deixar null ou remover
  if (req.body.valor_pago === 0 || req.body.valor_pago === null) {
    req.body.valor_pago = 0;
  }

  if (req.supervisor !== "S") {
    const isBaixa = (req.body.data_pagamento && req.body.data_pagamento !== '' && req.body.data_pagamento !== '0000-00-00') || (req.body.valor_pago && req.body.valor_pago > 0);
    
    if (isBaixa) {
      const temPermissaoBaixa = await helper.verificarPermissao('102.08', req.userId);
      if (!temPermissaoBaixa) return res.status(403).json({ message: "Você não tem permissão para baixar.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Recebimentos &gt; Lançamentos/baixas &gt; 102 - Geral &gt; Marcar Editar/Baixar</small>" });
    } else {
      const temPermissaoEditar = await helper.verificarPermissao('102.03', req.userId);
      if (!temPermissaoEditar) return res.status(403).json({ message: "Você não tem permissão para editar.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Recebimentos &gt; Lançamentos/baixas &gt; 102 - Geral &gt; Marcar Alterar</small>" });
    }
  }

  await foundItem
    .update(req.body)
    .then((num) => {
      if (num) {
        res.send({
          message: `Contas Receber ${id} atualizado.`,
        });
      } else {
        res.send({
          message: `Contas Receber ${id} não foi encontrado ou algum dado não pôde ser alterado!`,
        });
      }
    })
    .catch((err) => {
      console.error("Erro detalhado na atualização:", err);
      res.status(500).send({
        message: "Erro na atualização do Contas Receber " + id,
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

  const acesso = await acessoRecebimentos(req);
  if (!acesso.permitido) {
    return res.status(403).json({ message: "Acesso negado aos recebimentos." });
  }

  const where = { codigo: { [Op.in]: list_ids }, ...(await filiais.where(req, 'filial')) };
  if (acesso.restritoAoProprio) {
    where.vendedor = req.userId;
  }

  await ContasReceber.destroy({ where })
    .then((num) => {
      if (num > 0) {
        res.send({
          message: `Contas Receber(s) ${id} removido(s).`,
        });
      } else {
        res.send({
          message: `Contas Receber(s) ${id} não encontrado(s)!`,
        });
      }
    })
    .catch((err) => {
      res.status(500).send({
        message: "Erro na remo��o do(s) Contas Receber(s) " + id,
      });
    });
};

// Regra de acesso compartilhada com a análise do contas a receber (CRM e BI)
module.exports.acessoRecebimentos = acessoRecebimentos;
