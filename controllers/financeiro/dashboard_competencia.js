const { QueryTypes, Op } = require("sequelize");
const db_principal = require("../../databases/sq_principal");
const db_financeiro = require("../../databases/sq_financeiro");

function getSchemas() {
  return {
    financeiro: db_financeiro.config.database,
    principal: db_principal.config.database,
  };
}

module.exports.index = async function (req, res) {
  try {
    const schemas = getSchemas();

    const { filial, projeto, centro_custo, mes, ano, todos_planos, competencia_pagamento } =
      req.query;

    let centroCustoIds = [];
    if (centro_custo) {
      if (Array.isArray(centro_custo)) {
        centroCustoIds = centro_custo.map(c => parseInt(c, 10)).filter(c => !isNaN(c));
      } else if (typeof centro_custo === 'string' && centro_custo.trim() !== '') {
        centroCustoIds = centro_custo.split(',').map(c => parseInt(c.trim(), 10)).filter(c => !isNaN(c));
      }
    }
      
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

    if (!mes || !ano) {
      return res.status(400).json({
        success: false,
        message: "Parâmetros mês e ano são obrigatórios",
      });
    }

    const competencia = `${mes.padStart(2, "0")}/${ano}`;

    // Calcula primeiro e último dia do mês para filtro por data de pagamento
    const primeiroDia = `${ano}-${mes.padStart(2, "0")}-01`;
    const ultimoDia = new Date(ano, parseInt(mes), 0)
      .toISOString()
      .split("T")[0]; // Último dia do mês

    // Busca todos os planos financeiros ativos
    let planosQuery = `
            SELECT PL.CODIGO, PL.COD_CONTABIL, PL.NOME, PL.TIPO, PL.RECEITA_DESPESA
            FROM plano_financeiro PL
            WHERE PL.ATIVO = "S"
            AND PL.TIPO IN ("T", "O")
        `;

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
          competencia,
          totalReceitas: 0,
          totalDespesas: 0,
        },
      });
    }

    // Extrair IDs dos planos
    const planoIds = planos.map((p) => p.CODIGO);

    // Construir condições de competência baseadas no checkbox
    let condicaoCompetenciaPagar = "";
    let condicaoCompetenciaReceber = "";

    if (competencia_pagamento === "S") {
      // Filtro por data de pagamento
      condicaoCompetenciaPagar = `AND P.DATA_PGTO >= '${primeiroDia}' AND P.DATA_PGTO <= '${ultimoDia}'`;
      condicaoCompetenciaReceber = `AND P.DATA_PGTO >= '${primeiroDia}' AND P.DATA_PGTO <= '${ultimoDia}'`;
    } else {
      // Filtro por competência tradicional
      condicaoCompetenciaPagar = `AND P.COMPETENCIA = '${competencia}'`;
      condicaoCompetenciaReceber = `AND P.COMPETENCIA = '${competencia}'`;
    }

    // Consulta contas a pagar (despesas) - ATUALIZADA
    let pagarQuery = `
            SELECT
                PC.CODIGO,
                PC.COD_CONTABIL,
                PC.NOME As N_CUSTO,
                P.DATA_LANCAMENTO,
                P.COMPETENCIA,
                P.CODIGO as COD_PAGAR,
                if(ra.ID is not null, ra.PLANO_ID, P.CENTRO_CUSTO) as PP_PLANO,
                if(ra.ID is not null, ra.CENTROCUSTO_ID, P.DEPART) as PP_DEPART,
                if(ra.ID is not null, ra.PROJETO_ID, P.ID_PROJETO) as PPID_PROJETO,
                if(ra.ID is not null, ra.ATIVIDADE_ID, P.ID_ATIVIDADE) as PPID_ATIVIDADE,
                if(ra.VALOR > 0, ra.VALOR, P.VALOR) as VALOR,
                if(ra.PERCENTUAL > 0, ra.PERCENTUAL,0) as PERCENTUAL,
                If(ra.ID > 0, ra.ID, 0) as ID_RATEIO,
                if(ra.ID > 0, (select sum(mv.VALOR) from mv_conta_rateio mv where mv.RATEIO_ID = ra.ID), P.VALOR_PAGO) as VALOR_PAGO
            From ct_pagar P
                left outer join ct_rateio ra on ra.PAGAR_ID = P.CODIGO
                Left Outer Join ${schemas.principal}.plano_financeiro As PC On PC.CODIGO = if(ra.ID is not null, ra.PLANO_ID, P.CENTRO_CUSTO)
            Where P.CODIGO <> 0
                and ((P.AGRUP_DESTINO Is Null) Or (P.AGRUP_DESTINO = 0))
                And (if(ra.ID is not null, ra.PLANO_ID, P.CENTRO_CUSTO) IN (:planoIds))
                ${condicaoCompetenciaPagar}
        `;

    let pagarParams = {
      replacements: {
        planoIds: planoIds,
        filial: filial || null,
        projeto: projeto || null,
        idsFiliais: idsFiliais.length > 0 ? idsFiliais : [-1],
        centroCustoIds: centroCustoIds.length > 0 ? centroCustoIds : [-1],
      },
      type: QueryTypes.SELECT,
    };

    if (projeto) {
      pagarQuery += ` And if(ra.ID is not null, ra.PROJETO_ID, P.ID_PROJETO) = :projeto`;
      pagarParams.replacements.projeto = parseInt(projeto);
    }
    if (centroCustoIds.length > 0) {
      pagarQuery += ` And if(ra.ID is not null, ra.CENTROCUSTO_ID, P.DEPART) IN (:centroCustoIds)`;
    }
    if (filial) {
      pagarQuery += " And P.FILIAL = :filial";
    } else if (req.supervisor === 'N') {
      pagarQuery += " And P.FILIAL IN (:idsFiliais)";
    }

    // Consulta contas a receber (receitas)
    let receberQuery = `
            SELECT
                PC.CODIGO,
                PC.COD_CONTABIL,
                PC.NOME As NOME_PLANO,
                P.DATA_LANCAMENTO,
                P.COMPETENCIA,
                P.CODIGO as COD_PAGAR,
                if(ra.ID is not null, ra.PLANO_ID, P.CENTRO_CUSTO) as PP_PLANO,
                if(ra.ID is not null, ra.CENTROCUSTO_ID, P.DEPART) as PP_DEPART,
                if(ra.ID is not null, ra.PROJETO_ID, P.ID_PROJETO) as PPID_PROJETO,
                if(ra.ID is not null, ra.ATIVIDADE_ID, P.ID_ATIVIDADE) as PPID_ATIVIDADE,
                if(ra.VALOR > 0, ra.VALOR, P.VALOR) as VALOR,
                if(ra.PERCENTUAL > 0, ra.PERCENTUAL,0) as PERCENTUAL,
                If(ra.ID > 0, ra.ID, 0) as ID_RATEIO,
                if(ra.VALOR > 0, mv.VALOR, P.VALOR_PAGO) as VALOR_PAGO
            From ct_receb P
                left outer join ct_rateio ra on ra.RECEBER_ID = P.CODIGO
                left outer join mv_conta_rateio mv on mv.RATEIO_ID = ra.ID
                Left Outer Join ${schemas.principal}.plano_financeiro As PC On PC.CODIGO = if(ra.ID is not null, ra.PLANO_ID, P.CENTRO_CUSTO)
            Where P.CODIGO <> 0
                and ((P.AGRUP_DESTINO Is Null) Or (P.AGRUP_DESTINO = 0))
                And (if(ra.ID is not null, ra.PLANO_ID, P.CENTRO_CUSTO) IN (:planoIds))
                ${condicaoCompetenciaReceber}
        `;

    let receberParams = {
      replacements: {
        planoIds: planoIds,
        filial: filial || null,
        projeto: projeto || null,
        idsFiliais: idsFiliais.length > 0 ? idsFiliais : [-1],
        centroCustoIds: centroCustoIds.length > 0 ? centroCustoIds : [-1],
      },
      type: QueryTypes.SELECT,
    };

    if (projeto) {
      receberQuery += ` And if(ra.ID is not null, ra.PROJETO_ID, P.ID_PROJETO) = :projeto`;
      receberParams.replacements.projeto = parseInt(projeto);
    }
    if (centroCustoIds.length > 0) {
      receberQuery += ` And if(ra.ID is not null, ra.CENTROCUSTO_ID, P.DEPART) IN (:centroCustoIds)`;
    }
    if (filial) {
      receberQuery += " And P.FILIAL = :filial";
    } else if (req.supervisor === 'N') {
      receberQuery += " And P.FILIAL IN (:idsFiliais)";
    }

    // Executar consultas
    const [despesasResult, receitasResult] = await Promise.all([
      db_financeiro.query(pagarQuery, pagarParams),
      db_financeiro.query(receberQuery, receberParams),
    ]);

    // Processar resultados - Agrupar por plano para calcular totais
    const despesasMap = new Map();
    despesasResult.forEach((item) => {
      const planoId = parseInt(item.PP_PLANO);
      const valor = parseFloat(item.VALOR) || 0;
      if (despesasMap.has(planoId)) {
        despesasMap.set(planoId, despesasMap.get(planoId) + valor);
      } else {
        despesasMap.set(planoId, valor);
      }
    });

    const receitasMap = new Map();
    receitasResult.forEach((item) => {
      const planoId = parseInt(item.PP_PLANO);
      const valor = parseFloat(item.VALOR) || 0;
      if (receitasMap.has(planoId)) {
        receitasMap.set(planoId, receitasMap.get(planoId) + valor);
      } else {
        receitasMap.set(planoId, valor);
      }
    });

    // Calcular saldo (receber - pagar) para cada plano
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
        saldo: saldo.toFixed(2),
        totalReceita: totalReceita.toFixed(2),
        totalDespesa: totalDespesa.toFixed(2),
      };
    });

    // Função para agrupar e somar saldos hierarquicamente
    function agruparPlanos(planos) {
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
          partes.pop();
          const codigoPai = partes.join(".");
          if (mapaFilhos.has(codigoPai)) {
            mapaFilhos.get(codigoPai).push(plano.COD_CONTABIL);
          }
        }
      });

      // Calcular saldo dos pais a partir dos filhos diretos
      const codigosOrdenados = Array.from(mapaPlanos.keys()).sort((a, b) => {
        const nivelA = a.split(".").length;
        const nivelB = b.split(".").length;
        return nivelB - nivelA;
      });

      codigosOrdenados.forEach((codigo) => {
        const filhos = mapaFilhos.get(codigo) || [];
        filhos.forEach((filho) => {
          const saldoFilho = mapaSaldos.get(filho) || 0;
          const saldoPaiAtual = mapaSaldos.get(codigo) || 0;
          mapaSaldos.set(codigo, saldoPaiAtual + saldoFilho);
        });
      });

      // Filtrar planos: todos os pais são exibidos, folhas com saldo zero são ocultadas
      const planosFiltrados = planos.filter((plano) => {
        const saldo = mapaSaldos.get(plano.COD_CONTABIL) || 0;
        const filhos = mapaFilhos.get(plano.COD_CONTABIL) || [];
        return Math.abs(saldo) > 0.01 || filhos.length > 0;
      });

      // Atualizar saldos nos planos filtrados
      const planosAgrupados = planosFiltrados.map((plano) => {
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

      return planosAgrupados;
    }

    const planosFiltrados = agruparPlanos(planosComSaldos);

    // Calcular totais de receitas e despesas
    let totalReceitas = 0;
    let totalDespesas = 0;
    planosComSaldos.forEach((plano) => {
      const partes = plano.COD_CONTABIL.split(".");
      // Somente planos folha (sem filhos)
      if (
        !planos.some((p) => p.COD_CONTABIL.startsWith(plano.COD_CONTABIL + "."))
      ) {
        const saldo = parseFloat(plano.saldo);
        if (plano.RECEITA_DESPESA === "R" || plano.is_cancelamento) {
          totalReceitas += saldo; // Cancelamentos têm saldo negativo, abaterá da Receita
        } else if (plano.RECEITA_DESPESA === "D") {
          totalDespesas += saldo; // Despesas já são negativas
        } else {
          if (saldo > 0) {
            totalReceitas += saldo;
          } else if (saldo < 0) {
            totalDespesas += saldo;
          }
        }
      }
    });

    // Garantir que os valores sejam strings formatadas
    const totalReceitasStr = totalReceitas.toFixed(2);
    const totalDespesasStr = totalDespesas.toFixed(2);

    res.json({
      success: true,
      data: {
        planos: planosFiltrados,
        competencia,
        totalReceitas: totalReceitasStr,
        totalDespesas: totalDespesasStr,
      },
    });
  } catch (error) {
    console.error("Erro no dashboard competência:", error);
    res.status(500).json({
      success: false,
      message: "Erro ao processar dados do dashboard",
      error: error.message,
    });
  }
};
