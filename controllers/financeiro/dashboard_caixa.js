const { QueryTypes, Op } = require("sequelize");
const db_principal = require("../../databases/sq_principal");
const db_financeiro = require("../../databases/sq_financeiro");

module.exports.index = async function (req, res) {
  try {
    const { filial, projeto, data_inicial, data_final } = req.query;
    
    // Validação das datas
    if (!data_inicial || !data_final) {
      return res.status(400).json({
        success: false,
        message: "Parâmetros data_inicial e data_final são obrigatórios",
      });
    }

    console.log('Filtros recebidos:', { filial, projeto, data_inicial, data_final });

    // Buscar contas para o filtro
    const contasQuery = `
      SELECT DISTINCT CODIGO 
      FROM aguia_financeiro.ct_mvto 
      WHERE CODIGO IS NOT NULL
    `;
    const contasResult = await db_financeiro.query(contasQuery, {
      type: QueryTypes.SELECT,
    });
    const contas = contasResult.map(item => item.CODIGO);

    console.log('Contas encontradas:', contas.length);

    // Busca todos os planos financeiros ativos
    const planosQuery = `
      SELECT PL.CODIGO, PL.COD_CONTABIL, PL.NOME, PL.TIPO, PL.RECEITA_DESPESA
      FROM plano_financeiro PL
      WHERE PL.ATIVO = "S"
      AND PL.PLANO_CONTAS = "P"
      AND PL.TIPO IN ("T", "O")
      AND PL.TOTAL_RESULT = "S"
      ORDER BY PL.COD_CONTABIL
    `;
    const planos = await db_principal.query(planosQuery, {
      type: QueryTypes.SELECT,
    });

    console.log('Planos encontrados:', planos.length);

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
        If(MV.CREDITO_DEBITO = "D", 
        (if(ra.VALOR > 0, ra.VALOR, MV.VALOR)), 0) As DEBITO,
        if(ra.ID is not null, ra.PLANO_ID, CP.CENTRO_CUSTO) as PP_PLANO
      From aguia_financeiro.mv_conta As MV 
        left outer join aguia_financeiro.mv_conta_rateio mra on mra.MV_CONTA_ID = MV.CODIGO  
        left outer join aguia_financeiro.ct_rateio ra on ra.ID = mra.RATEIO_ID  
        left join aguia_financeiro.contas_mvtos cm on cm.MVTO_CONTA = MV.CODIGO  
        left join aguia_financeiro.ct_pagar cp on cp.CODIGO = cm.CT_PAGAR_RECEB and cm.PAGAR_RECEB = "P"
      Where MV.CODIGO <> 0 
        And (if(ra.ID is not null, ra.PLANO_ID, CP.CENTRO_CUSTO) IN (:planoIds))
        And MV.CONTA IN (:contas)
        And MV.DATA_CONCILIACAO BETWEEN :data_inicial AND :data_final
        And MV.CONCILIADO = "S"
    `;

    let pagarParams = {
      replacements: {
        data_inicial,
        data_final,
        planoIds: planoIds,
        contas: contas,
        filial: filial || null,
        projeto: projeto || null,
      },
      type: QueryTypes.SELECT,
    };

    // Adicionar filtros condicionais
    if (filial) {
      pagarQuery += ` AND CP.FILIAL = :filial`;
    }

    if (projeto) {
      pagarQuery += ` AND CP.ID_PROJETO = :projeto`;
    }

    // Consulta contas a receber (receitas)
    let receberQuery = `
      SELECT
        If(MV.CREDITO_DEBITO = "C", 
        (if(ra.VALOR > 0, ra.VALOR, MV.VALOR)), 0) As CREDITO,
        if(ra.ID is not null, ra.PLANO_ID, CR.CENTRO_CUSTO) as PP_PLANO
      From aguia_financeiro.mv_conta As MV  
        left outer join aguia_financeiro.mv_conta_rateio mra on mra.MV_CONTA_ID = MV.CODIGO  
        left outer join aguia_financeiro.ct_rateio ra on ra.ID = mra.RATEIO_ID  
        left join aguia_financeiro.contas_mvtos cm on cm.MVTO_CONTA = MV.CODIGO  
        left join aguia_financeiro.ct_receb cr on cr.CODIGO = cm.CT_PAGAR_RECEB and cm.PAGAR_RECEB = "R" 
      Where MV.CODIGO <> 0  
        And (if(ra.ID is not null, ra.PLANO_ID, CR.CENTRO_CUSTO) IN (:planoIds))
        And MV.CONTA IN (:contas)
        And MV.DATA_CONCILIACAO BETWEEN :data_inicial AND :data_final
        And MV.CONCILIADO = "S"
    `;

    let receberParams = {
      replacements: {
        data_inicial,
        data_final,
        planoIds: planoIds,
        contas: contas,
        filial: filial || null,
        projeto: projeto || null,
      },
      type: QueryTypes.SELECT,
    };

    // Adicionar filtros condicionais
    if (filial) {
      receberQuery += ` AND CR.FILIAL = :filial`;
    }

    if (projeto) {
      receberQuery += ` AND CR.ID_PROJETO = :projeto`;
    }

    console.log('Executando consultas...');

    // Executar consultas
    const [despesasResult, receitasResult] = await Promise.all([
      db_financeiro.query(pagarQuery, pagarParams),
      db_financeiro.query(receberQuery, receberParams),
    ]);

    console.log('Despesas encontradas:', despesasResult.length);
    console.log('Receitas encontradas:', receitasResult.length);

    // Processar resultados - Agrupar por plano para calcular totais
    const despesasMap = new Map();
    despesasResult.forEach((item) => {
      const planoId = parseInt(item.PP_PLANO);
      const valor = parseFloat(item.DEBITO) || 0;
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
      const planoId = parseInt(item.PP_PLANO);
      const valor = parseFloat(item.CREDITO) || 0;
      if (valor > 0) {
        if (receitasMap.has(planoId)) {
          receitasMap.set(planoId, receitasMap.get(planoId) + valor);
        } else {
          receitasMap.set(planoId, valor);
        }
      }
    });

    console.log('Despesas por plano:', Array.from(despesasMap.entries()));
    console.log('Receitas por plano:', Array.from(receitasMap.entries()));

    // Calcular saldo (receitas - despesas) para cada plano
    const planosComSaldos = planos.map((plano) => {
      const totalDespesa = despesasMap.get(plano.CODIGO) || 0;
      const totalReceita = receitasMap.get(plano.CODIGO) || 0;
      const saldo = totalReceita - totalDespesa;
      
      console.log(`Plano ${plano.COD_CONTABIL}: Receita=${totalReceita}, Despesa=${totalDespesa}, Saldo=${saldo}`);
      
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
          // Ou se quiser somar movimentação própria + filhos, remova esta verificação
          if (mapaSaldos.get(codigo) === 0) {
            mapaSaldos.set(codigo, saldoTotal);
          } else {
            // Se o plano pai já tem valor, mantém o valor original
            // Ou some com os filhos: mapaSaldos.set(codigo, mapaSaldos.get(codigo) + saldoTotal);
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
          totalDespesa: (saldoAtualizado < 0 ? Math.abs(saldoAtualizado) : 0).toFixed(2),
        };
      });

      return planosAtualizados;
    }

    const planosFiltrados = calcularSaldosHierarquicos(planosComSaldos);

    console.log('Planos após agrupamento hierárquico:', planosFiltrados.length);

    // Calcular totais de receitas e despesas para os cards
    let totalReceitas = 0;
    let totalDespesas = 0;
    
    planosFiltrados.forEach((plano) => {
      const saldo = parseFloat(plano.saldo);
      if (saldo > 0) {
        totalReceitas += saldo;
      } else if (saldo < 0) {
        totalDespesas += Math.abs(saldo);
      }
    });

    // Garantir que os valores sejam strings formatadas
    const totalReceitasStr = totalReceitas.toFixed(2);
    const totalDespesasStr = totalDespesas.toFixed(2);

    console.log('Totais finais - Receitas:', totalReceitasStr, 'Despesas:', totalDespesasStr);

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