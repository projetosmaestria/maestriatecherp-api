const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const db_financeiro = require('../../databases/sq_financeiro');

module.exports.index = async function (req, res) {
    try {
        
        const { filial, projeto, mes, ano } = req.query;
        
        if (!mes || !ano) {
            return res.status(400).json({
                success: false,
                message: 'Parâmetros mês e ano são obrigatórios'
            });
        }
        
        const competencia = `${mes.padStart(2, '0')}/${ano}`;
        
        // Busca todos os planos financeiros ativos
        const planosQuery = `
            SELECT PL.CODIGO, PL.COD_CONTABIL, PL.NOME, PL.TIPO, PL.SUPERIOR, 
                   PL.RECEITA_DESPESA, PL.ID_CONTA_TITULAR 
            FROM plano_financeiro PL 
            WHERE PL.ATIVO = "S" 
            AND PL.PLANO_CONTAS = "P" 
            AND PL.TIPO IN ("T", "O") 
            AND PL.TOTAL_RESULT = "S" 
            ORDER BY PL.COD_CONTABIL
        `;
        
        const planos = await db_principal.query(planosQuery, { type: QueryTypes.SELECT });
        
        // Extrair IDs dos planos
        const planoIds = planos.map(p => p.CODIGO);
        
        if (planoIds.length === 0) {
            return res.json({
                success: true,
                data: {
                    planos: [],
                    totais: {
                        receitas: "0.00",
                        despesas: "0.00",
                        resultado: "0.00"
                    },
                    competencia
                }
            });
        }
        
        // Consulta contas a pagar com COALESCE
        let pagarQuery = `
            SELECT 
                IF(ra.PLANO_ID > 0, ra.PLANO_ID, P.CENTRO_CUSTO) as plano_id,
                SUM(COALESCE(ra.VALOR, P.VALOR)) as total
            FROM ct_pagar P 
            LEFT OUTER JOIN ct_rateio ra ON ra.PAGAR_ID = P.CODIGO 
            LEFT OUTER JOIN mv_conta_rateio mv ON mv.RATEIO_ID = ra.ID 
            WHERE P.CODIGO <> 0 
            AND ((P.AGRUP_DESTINO IS NULL) OR (P.AGRUP_DESTINO = 0))  
            AND (IF(ra.PLANO_ID > 0, ra.PLANO_ID, P.CENTRO_CUSTO) IN (:planoIds))
            AND P.COMPETENCIA = :competencia
        `;

        let pagarParams = { 
            replacements: { 
                planoIds,
                competencia,
                filial: filial || null
            },
            type: QueryTypes.SELECT 
        };

        // Filtro de filial
        if (filial) {
            pagarQuery += ' AND P.FILIAL = :filial';
        }

        // Filtro de projeto - CORRIGIDO
        if (projeto) {
            pagarQuery += ` AND (
                (ra.ID IS NOT NULL AND ra.PROJETO_ID = :projeto) OR 
                (ra.ID IS NULL AND P.ID_PROJETO = :projeto)
            )`;
            pagarParams.replacements.projeto = parseInt(projeto);
        }

        pagarQuery += ' GROUP BY IF(ra.PLANO_ID > 0, ra.PLANO_ID, P.CENTRO_CUSTO)';

        // Consulta contas a receber com COALESCE
        let receberQuery = `
            SELECT 
                IF(ra.PLANO_ID > 0, ra.PLANO_ID, P.CENTRO_CUSTO) as plano_id,
                SUM(COALESCE(ra.VALOR, P.VALOR)) as total
            FROM ct_receb P 
            LEFT OUTER JOIN ct_rateio ra ON ra.RECEBER_ID = P.CODIGO 
            LEFT OUTER JOIN mv_conta_rateio mv ON mv.RATEIO_ID = ra.ID 
            WHERE P.CODIGO <> 0 
            AND ((P.AGRUP_DESTINO IS NULL) OR (P.AGRUP_DESTINO = 0))  
            AND (IF(ra.PLANO_ID > 0, ra.PLANO_ID, P.CENTRO_CUSTO) IN (:planoIds))
            AND P.COMPETENCIA = :competencia
        `;

        let receberParams = { 
            replacements: { 
                planoIds,
                competencia,
                filial: filial || null 
            },
            type: QueryTypes.SELECT 
        };

        // Filtro de filial
        if (filial) {
            receberQuery += ' AND P.FILIAL = :filial';
        }

        // Filtro de projeto - CORRIGIDO
        if (projeto) {
            receberQuery += ` AND (
                (ra.ID IS NOT NULL AND ra.PROJETO_ID = :projeto) OR 
                (ra.ID IS NULL AND P.ID_PROJETO = :projeto)
            )`;
            receberParams.replacements.projeto = parseInt(projeto);
        }

        receberQuery += ' GROUP BY IF(ra.PLANO_ID > 0, ra.PLANO_ID, P.CENTRO_CUSTO)';
        
        const [despesasResult, receitasResult] = await Promise.all([
            db_financeiro.query(pagarQuery, pagarParams),
            db_financeiro.query(receberQuery, receberParams)
        ]);
        
        // LOG ESPECÍFICO PARA PLANO 436
        console.log('=== DEBUG PLANO 436 ===');
        console.log('Competência:', competencia);
        console.log('Filial:', filial || 'Todas');
        console.log('Projeto:', projeto || 'Todos');
        
        // Log para contas a pagar do plano 436
        const despesa436 = despesasResult.find(item => parseInt(item.plano_id) === 436);
        console.log('Contas a Pagar - Plano 436:', despesa436 ? parseFloat(despesa436.total) : 0);
        
        // Log para contas a receber do plano 436
        const receita436 = receitasResult.find(item => parseInt(item.plano_id) === 436);
        console.log('Contas a Receber - Plano 436:', receita436 ? parseFloat(receita436.total) : 0);
        
        // Log detalhado de todos os resultados
        console.log('Total registros contas a pagar:', despesasResult.length);
        console.log('Total registros contas a receber:', receitasResult.length);
        
        // Log dos primeiros 5 registros de cada para verificação
        console.log('Primeiros 5 registros contas a pagar:', despesasResult.slice(0, 5));
        console.log('Primeiros 5 registros contas a receber:', receitasResult.slice(0, 5));
        console.log('========================');
        
        const despesasMap = new Map();
        despesasResult.forEach(item => {
            despesasMap.set(parseInt(item.plano_id), parseFloat(item.total) || 0);
        });
        
        const receitasMap = new Map();
        receitasResult.forEach(item => {
            receitasMap.set(parseInt(item.plano_id), parseFloat(item.total) || 0);
        });
        
        // Processa planos - primeiro calcula saldos individuais
        const planosComSaldos = [];
        const planoMap = new Map();
        
        for (const plano of planos) {
            const totalDespesa = despesasMap.get(plano.CODIGO) || 0;
            const totalReceita = receitasMap.get(plano.CODIGO) || 0;
            
            // Calcular saldo do plano (Receitas - Despesas)
            const saldo = totalReceita - totalDespesa;
            
            const planoComSaldo = {
                ...plano,
                saldo: saldo,
                totalReceita: totalReceita,
                totalDespesa: totalDespesa,
                nivel: 0 // Inicializa nível
            };
            
            planosComSaldos.push(planoComSaldo);
            planoMap.set(plano.CODIGO, planoComSaldo);
        }
        
        // Função para determinar o nível hierárquico baseado no código contábil
        function determinarNivel(codContabil) {
            const partes = codContabil.split('.');
            return partes.length;
        }
        
        // Determinar nível de cada plano
        planosComSaldos.forEach(plano => {
            plano.nivel = determinarNivel(plano.COD_CONTABIL);
        });
        
        // Função para encontrar todos os planos "filhos" de um plano "pai"
        function encontrarFilhos(codContabilPai) {
            return planosComSaldos.filter(plano => {
                return plano.COD_CONTABIL.startsWith(codContabilPai + '.') && 
                       plano.nivel === determinarNivel(codContabilPai) + 1;
            });
        }
        
        // Calcular saldos hierárquicos (de baixo para cima)
        // Ordenar planos por nível (do maior para o menor)
        const planosPorNivel = [...planosComSaldos].sort((a, b) => b.nivel - a.nivel);
        
        for (const plano of planosPorNivel) {
            if (plano.TIPO === 'T') {
                // Encontrar todos os planos que são filhos deste plano titular
                const filhos = encontrarFilhos(plano.COD_CONTABIL);
                
                if (filhos.length > 0) {
                    // Somar os saldos dos filhos
                    let saldoTotal = 0;
                    let receitaTotal = 0;
                    let despesaTotal = 0;
                    
                    filhos.forEach(filho => {
                        saldoTotal += filho.saldo;
                        receitaTotal += filho.totalReceita;
                        despesaTotal += filho.totalDespesa;
                    });
                    
                    // Atualizar saldo do plano titular
                    plano.saldo = saldoTotal;
                    plano.totalReceita = receitaTotal;
                    plano.totalDespesa = despesaTotal;
                }
            }
        }
        
        // Calcular totais para os cards
        let totalReceitas = 0;
        let totalDespesas = 0;
        let resultadoOperacional = 0;

        // Somar TODOS os planos financeiros para Receitas e Despesas
        for (const plano of planosComSaldos) {
            if (plano.RECEITA_DESPESA === 'R') {
                totalReceitas += plano.totalReceita;
            } else if (plano.RECEITA_DESPESA === 'D') {
                totalDespesas += plano.totalDespesa;
            }
        }

        // Calcular Resultado Operacional APENAS com o plano 01 (nível 1)
        const plano01 = planosComSaldos.find(p => p.COD_CONTABIL === '01');
        if (plano01) {
            resultadoOperacional = plano01.saldo;
        } else {
            // Fallback: procurar qualquer plano de nível 1 se o 01 não existir
            const planosNivel1 = planosComSaldos.filter(p => p.nivel === 1);
            if (planosNivel1.length > 0) {
                resultadoOperacional = planosNivel1[0].saldo;
            } else {
                resultadoOperacional = totalReceitas - totalDespesas;
            }
        }
        
        console.log('Processamento concluído:', {
            planosComSaldos: planosComSaldos.length,
            totalReceitas,
            totalDespesas,
            resultadoOperacional
        });
        
        // Organiza planos por hierarquia e ordenar por COD_CONTABIL
        const planosHierarquicos = [];
        
        // Função recursiva para adicionar planos e seus filhos
        function adicionarPlanosRecursivamente(codigoPai, nivelAtual) {
            const filhos = planosComSaldos
                .filter(p => {
                    if (nivelAtual === 0) {
                        return p.nivel === 1; // Planos de nível 1 não têm pai
                    } else {
                        return p.COD_CONTABIL.startsWith(codigoPai + '.') && 
                               p.nivel === nivelAtual + 1;
                    }
                })
                .sort((a, b) => a.COD_CONTABIL.localeCompare(b.COD_CONTABIL));
            
            for (const filho of filhos) {
                planosHierarquicos.push({
                    ...filho,
                    saldo: filho.saldo.toFixed(2),
                    totalReceita: filho.totalReceita.toFixed(2),
                    totalDespesa: filho.totalDespesa.toFixed(2)
                });
                
                // Chamada recursiva para adicionar os filhos deste filho
                adicionarPlanosRecursivamente(filho.COD_CONTABIL, filho.nivel);
            }
        }
        
        // Inicia a construção hierárquica a partir do nível 0
        adicionarPlanosRecursivamente('', 0);
        
        res.json({
            success: true,
            data: {
                planos: planosHierarquicos,
                totais: {
                    receitas: totalReceitas.toFixed(2),
                    despesas: totalDespesas.toFixed(2),
                    resultado: resultadoOperacional.toFixed(2)
                },
                competencia
            }
        });
        
    } catch (error) {
        console.error('Erro no dashboard competência:', error);
        res.status(500).json({
            success: false,
            message: 'Erro ao processar dados do dashboard',
            error: error.message
        });
    }
};