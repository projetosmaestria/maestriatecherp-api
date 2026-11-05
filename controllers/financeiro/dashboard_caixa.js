const { QueryTypes, Op } = require("sequelize");
const db_principal = require("../../databases/sq_principal");
const db_financeiro = require("../../databases/sq_financeiro");
const contasAcesso = require("../../services/financeiro/contas_acesso");

module.exports.index = async function (req, res) {
  try {
    const { filial, projeto, data_inicial, data_final, todos_planos } =
      req.query;

    // Obtendo as filiais permitidas caso não seja supervisor e não tenha selecionado uma filial específica
    let idsFiliais = [];
    if (!filial && req.supervisor === 'N') {
      const UsuarioFilial = require("../../models/vendas/usuario_filial");
      const filiaisPermitidas = await UsuarioFilial.findAll({
        where: { id_usuario: req.userId },
        attributes: ['id_filial']
      });
      idsFiliais = filiaisPermitidas.map(f => f.id_filial);
      if (idsFiliais.length === 0) {
        idsFiliais = [-1]; // Força ID inexistente caso não tenha acesso a nenhuma filial
      }
    }

    // Validação das datas
    if (!data_inicial || !data_final) {
      return res.status(400).json({
        success: false,
        message: "Parâmetros data_inicial e data_final são obrigatórios",
      });
    }

    // Buscar contas para o filtro: só as liberadas ao usuário em Colaboradores > Contas do colaborador
    // (supervisor e acesso restrito: todas), regra única de services/financeiro/contas_acesso.js
    const contasQuery = `
      SELECT DISTINCT CODIGO 
      FROM ct_mvto 
      WHERE CODIGO IS NOT NULL ${await contasAcesso.condicao(req, "CODIGO")}
    `;
    const contasResult = await db_financeiro.query(contasQuery, {
      type: QueryTypes.SELECT,
    });
    const contas = contasResult.map((item) => item.CODIGO);
    if (!contas.length) contas.push(-1); // nenhuma conta liberada: nenhum movimento

    //Condicional para o filtro TOTAL_RESULT
    let planosQuery = `
      SELECT PL.CODIGO, PL.COD_CONTABIL, PL.NOME, PL.TIPO, PL.RECEITA_DESPESA
      FROM plano_financeiro PL
      WHERE PL.ATIVO = "S"
      
      AND PL.TIPO IN ("T", "O")
    `;

    // Adiciona condição TOTAL_RESULT apenas se todos_planos não estiver marcado
    if (todos_planos !== "S") {
      planosQuery += ` AND PL.TOTAL_RESULT = "S"`;
    }

    planosQuery += ` ORDER BY PL.COD_CONTABIL`;

    const planos = await db_principal.query(planosQuery, {
      type: QueryTypes.SELECT,
    });

    if (planos.length === 0) {
      return res.json({
        success: true,
        data: {
          planos: [],
          totalReceitas: 0,
          totalDespesas: 0,
        },
      });
    }

    // Extrair IDs dos planos
    const planoIds = planos.map((p) => p.CODIGO);

    // Consulta contas a pagar (despesas)
    let pagarQuery = `
      SELECT
        if(ra.ID is not null, ra.PLANO_ID, coalesce(cp.CENTRO_CUSTO, MV.CENTRO_CUSTO)) as PLANO_CODIGO,
        SUM(if(ra.VALOR > 0, ra.VALOR, MV.VALOR)) As VALOR
      From mv_conta As MV
        left outer join mv_conta_rateio mra on mra.MV_CONTA_ID = MV.CODIGO
        left outer join ct_rateio ra on ra.ID = mra.RATEIO_ID
        left join contas_mvtos cm on cm.MVTO_CONTA = MV.CODIGO
        left join ct_pagar cp on cp.CODIGO = cm.CT_PAGAR_RECEB and cm.PAGAR_RECEB = "P" 
      Where MV.CODIGO <> 0 
        And (if(ra.ID is not null, ra.PLANO_ID, coalesce(cp.CENTRO_CUSTO, MV.CENTRO_CUSTO)) IN (:planoIds))
        And MV.CONTA IN (:contas)
        And MV.DATA_CONCILIACAO BETWEEN :data_inicial AND :data_final
        And MV.CONCILIADO = "S"
        AND (cp.AGRUP_DESTINO = 0 OR cp.AGRUP_DESTINO IS NULL)
    `;

    let pagarParams = {
      replacements: {
        data_inicial,
        data_final,
        planoIds: planoIds,
        contas: contas,
        filial: filial || null,
        projeto: projeto || null,
        idsFiliais: idsFiliais.length > 0 ? idsFiliais : [-1],
      },
      type: QueryTypes.SELECT,
    };

    // Adiciona filtros condicionais para filial e projeto
    if (filial) {
      pagarQuery += ` AND cp.FILIAL = :filial`;
    } else if (req.supervisor === 'N') {
      pagarQuery += ` AND cp.FILIAL IN (:idsFiliais)`;
    }

    if (projeto) {
      pagarQuery += ` AND (cp.ID_PROJETO = :projeto OR ra.PROJETO_ID = :projeto)`;
    }

    // Adiciona agrupamento por plano financeiro
    pagarQuery += ` GROUP BY if(ra.ID is not null, ra.PLANO_ID, coalesce(cp.CENTRO_CUSTO, MV.CENTRO_CUSTO))`;

    // Consulta contas a receber (receitas)
    let receberQuery = `
      SELECT
        If(MV.CREDITO_DEBITO = "C", 
        (if(ra.VALOR > 0, ra.VALOR, MV.VALOR)), 0) As CREDITO,
        if(ra.ID is not null, ra.PLANO_ID, coalesce(cr.CENTRO_CUSTO, MV.CENTRO_CUSTO)) as PP_PLANO
      From mv_conta As MV  
        left outer join mv_conta_rateio mra on mra.MV_CONTA_ID = MV.CODIGO  
        left outer join ct_rateio ra on ra.ID = mra.RATEIO_ID  
        left join contas_mvtos cm on cm.MVTO_CONTA = MV.CODIGO  
        left join ct_receb cr on cr.CODIGO = cm.CT_PAGAR_RECEB and cm.PAGAR_RECEB = "R" 
      Where MV.CODIGO <> 0  
        And (if(ra.ID is not null, ra.PLANO_ID, coalesce(cr.CENTRO_CUSTO, MV.CENTRO_CUSTO)) IN (:planoIds))
        And MV.CONTA IN (:contas)
        And MV.DATA_CONCILIACAO BETWEEN :data_inicial AND :data_final
        And MV.CONCILIADO = "S"
        AND (cr.AGRUP_DESTINO = 0 OR cr.AGRUP_DESTINO IS NULL)
    `;

    let receberParams = {
      replacements: {
        data_inicial,
        data_final,
        planoIds: planoIds,
        contas: contas,
        filial: filial || null,
        projeto: projeto || null,
        idsFiliais: idsFiliais.length > 0 ? idsFiliais : [-1],
      },
      type: QueryTypes.SELECT,
    };

    // Adiciona filtros condicionais para filial e projeto
    if (filial) {
      receberQuery += ` AND cr.FILIAL = :filial`;
    } else if (req.supervisor === 'N') {
      receberQuery += ` AND cr.FILIAL IN (:idsFiliais)`;
    }

    if (projeto) {
      receberQuery += ` AND (cr.ID_PROJETO = :projeto OR ra.PROJETO_ID = :projeto)`;
    }

    // Executar consultas
    const [despesasResult, receitasResult] = await Promise.all([
      db_financeiro.query(pagarQuery, pagarParams),
      db_financeiro.query(receberQuery, receberParams),
    ]);

    // Processar resultados - Agrupar por plano para calcular totais
    const despesasMap = new Map();
    despesasResult.forEach((item) => {
      const planoId = parseInt(item.PLANO_CODIGO); // Agora usa PLANO_CODIGO
      const valor = parseFloat(item.VALOR) || 0;
      if (valor > 0) {
        if (despesasMap.has(planoId)) {
          despesasMap.set(planoId, despesasMap.get(planoId) + valor);
        } else {
          despesasMap.set(planoId, valor);
        }
      }
    });

    const receitasMap = new Map();
    receitasResult.forEach((item) => {
      const planoId = parseInt(item.PP_PLANO); // Mantém PP_PLANO para receitas
      const valor = parseFloat(item.CREDITO) || 0;
      if (valor > 0) {
        if (receitasMap.has(planoId)) {
          receitasMap.set(planoId, receitasMap.get(planoId) + valor);
        } else {
          receitasMap.set(planoId, valor);
        }
      }
    });

    // Calcular saldo (receitas - despesas) para cada plano
    const planosComSaldos = planos.map((plano) => {
      const totalDespesa = despesasMap.get(plano.CODIGO) || 0;
      const totalReceita = receitasMap.get(plano.CODIGO) || 0;
      let saldo = totalReceita - totalDespesa;

      // Ajuste para considerar Cancelamentos/Devoluções como despesa (negativo)
      const nomeLower = plano.NOME ? plano.NOME.toLowerCase() : "";
      if (nomeLower.includes("cancelamento") || nomeLower.includes("devoluç")) {
        saldo = -Math.abs(saldo); // Força a ser negativo
        plano.RECEITA_DESPESA = "D"; // Altera para exibir como despesa
        plano.is_cancelamento = true;
      }

      return {
        ...plano,
        saldo: saldo,
        totalReceita: totalReceita,
        totalDespesa: totalDespesa,
      };
    });

    // Função para calcular saldos hierarquicamente
    function calcularSaldosHierarquicos(planos) {
      const mapaPlanos = new Map();
      const mapaSaldos = new Map();
      const mapaFilhos = new Map();

      // Inicializa os mapas
      planos.forEach((plano) => {
        mapaPlanos.set(plano.COD_CONTABIL, plano);
        mapaSaldos.set(plano.COD_CONTABIL, parseFloat(plano.saldo));
        mapaFilhos.set(plano.COD_CONTABIL, []);
      });

      // Mapear filhos para cada plano
      planos.forEach((plano) => {
        const partes = plano.COD_CONTABIL.split(".");
        if (partes.length > 1) {
          // Encontrar todos os pais possíveis
          for (let i = partes.length - 1; i > 0; i--) {
            const codigoPai = partes.slice(0, i).join(".");
            if (mapaFilhos.has(codigoPai)) {
              // Adicionar apenas se for filho direto
              const nivelFilho = partes.length;
              const nivelPai = codigoPai.split(".").length;
              if (nivelFilho === nivelPai + 1) {
                mapaFilhos.get(codigoPai).push(plano.COD_CONTABIL);
              }
            }
          }
        }
      });

      // Calcular saldo dos pais a partir dos filhos (do nível mais baixo para o mais alto)
      const codigosOrdenados = Array.from(mapaPlanos.keys()).sort((a, b) => {
        const nivelA = a.split(".").length;
        const nivelB = b.split(".").length;
        return nivelB - nivelA; // Ordena do maior nível para o menor
      });

      codigosOrdenados.forEach((codigo) => {
        const filhos = mapaFilhos.get(codigo) || [];
        if (filhos.length > 0) {
          let saldoTotal = 0;
          filhos.forEach((filho) => {
            saldoTotal += mapaSaldos.get(filho) || 0;
          });
          // Só atualiza se o plano pai não tiver movimentação própria
          if (mapaSaldos.get(codigo) === 0) {
            mapaSaldos.set(codigo, saldoTotal);
          }
        }
      });

      // Filtrar planos com saldo zero e sem filhos
      const planosFiltrados = planos.filter((plano) => {
        const saldo = Math.abs(mapaSaldos.get(plano.COD_CONTABIL) || 0);
        const filhos = mapaFilhos.get(plano.COD_CONTABIL) || [];

        // Mantém o plano se:
        // 1. Tem saldo diferente de zero OU
        // 2. Tem filhos (mesmo que saldo seja zero)
        return saldo > 0.01 || filhos.length > 0;
      });

      // Atualizar saldos nos planos filtrados
      const planosAtualizados = planosFiltrados.map((plano) => {
        const saldoAtualizado = mapaSaldos.get(plano.COD_CONTABIL) || 0;
        return {
          ...plano,
          saldo: saldoAtualizado.toFixed(2),
          totalReceita: (saldoAtualizado > 0 ? saldoAtualizado : 0).toFixed(2),
          totalDespesa: (saldoAtualizado < 0
            ? Math.abs(saldoAtualizado)
            : 0
          ).toFixed(2),
        };
      });

      return planosAtualizados;
    }

    const planosFiltrados = calcularSaldosHierarquicos(planosComSaldos);

    // Calcular totais de receitas e despesas para os cards
    let totalReceitas = 0;
    let totalDespesas = 0;

    planosFiltrados.forEach((plano) => {
      // Somente planos folha (sem filhos)
      if (
        !planos.some((p) => p.COD_CONTABIL.startsWith(plano.COD_CONTABIL + "."))
      ) {
        const saldo = parseFloat(plano.saldo);
        if (plano.RECEITA_DESPESA === "R" || plano.is_cancelamento) {
          totalReceitas += saldo;
        } else if (plano.RECEITA_DESPESA === "D") {
          totalDespesas += saldo; // Na lógica do caixa, vamos somar o valor com o sinal que vier
        } else {
          if (saldo > 0) {
            totalReceitas += saldo;
          } else if (saldo < 0) {
            totalDespesas += saldo;
          }
        }
      }
    });

    // O Dashboard Caixa espera despesas como valor positivo, então convertemos no final
    totalDespesas = Math.abs(totalDespesas);

    // Garantir que os valores sejam strings formatadas
    const totalReceitasStr = totalReceitas.toFixed(2);
    const totalDespesasStr = totalDespesas.toFixed(2);

    res.json({
      success: true,
      data: {
        planos: planosFiltrados,
        totalReceitas: totalReceitasStr,
        totalDespesas: totalDespesasStr,
      },
    });
  } catch (error) {
    console.error("Erro no dashboard caixa:", error);
    res.status(500).json({
      success: false,
      message: "Erro ao processar dados do dashboard",
      error: error.message,
    });
  }
};
