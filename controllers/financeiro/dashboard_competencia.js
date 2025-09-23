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
            LEFT OUTER JOIN ct_rateio ra ON ra.PAGAR_ID = P.CODIGO 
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
                nivel: 0
            };
            
            planosComSaldos.push(planoComSaldo);
            planoMap.set(plano.CODIGO, planoComSaldo);
        }
        
        // FILTRO: Remover planos operacionais (TIPO 'O') que não possuem saldo
        const planosFiltrados = planosComSaldos.filter(plano => {
            // Manter todos os planos titulares (TIPO 'T')
            if (plano.TIPO === 'T') {
                return true;
            }
            
            // Para planos operacionais (TIPO 'O'), verificar se possuem saldo
            if (plano.TIPO === 'O') {
                return Math.abs(plano.saldo) > 0.01; // Considera valores acima de 1 centavo
            }
            
            return false;
        });
        
        // console.log('Planos filtrados:', {
        //     totalPlanos: planos.length,
        //     planosComSaldo: planosFiltrados.length,
        //     planosOcultos: planos.length - planosFiltrados.length
        // });
        
        // Determinar nível de cada plano
        planosFiltrados.forEach(plano => {
            plano.nivel = determinarNivel(plano.COD_CONTABIL);
        });
        
        // Função para determinar o nível hierárquico baseado no código contábil
        function determinarNivel(codContabil) {
            const partes = codContabil.split('.');
            return partes.length;
        }
        
        // Função para encontrar todos os planos "filhos" de um plano "pai"
        function encontrarFilhos(codContabilPai) {
            return planosFiltrados.filter(plano => {
                return plano.COD_CONTABIL.startsWith(codContabilPai + '.') && 
                       plano.nivel === determinarNivel(codContabilPai) + 1;
            });
        }
        
        // Calcular saldos hierárquicos (de baixo para cima)
        // Ordenar planos por nível (do maior para o menor)
        const planosPorNivel = [...planosFiltrados].sort((a, b) => b.nivel - a.nivel);
        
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
        
        // CALCULAR TOTAIS CONFORME ESPECIFICADO
        let totalReceitas = 0;
        let totalDespesas = 0;
        let resultadoOperacional = 0;

        // Encontrar a conta 01 (nível 1)
        const conta01 = planosFiltrados.find(p => p.COD_CONTABIL === '01');
        if (conta01) {
            resultadoOperacional = conta01.saldo;
            
            // Encontrar as contas específicas para receitas (01.01 e 01.02)
            const conta0101 = planosFiltrados.find(p => p.COD_CONTABIL === '01.01');
            const conta0102 = planosFiltrados.find(p => p.COD_CONTABIL === '01.02');
            
            // Encontrar a conta específica para despesas (01.03)
            const conta0103 = planosFiltrados.find(p => p.COD_CONTABIL === '01.03');
            
            // Calcular receitas: somar saldos das contas 01.01 e 01.02
            if (conta0101) totalReceitas += conta0101.saldo;
            if (conta0102) totalReceitas += conta0102.saldo;
            
            // Calcular despesas: usar o saldo da conta 01.03 (que será negativo)
            if (conta0103) totalDespesas += Math.abs(conta0103.saldo);
            
            // console.log('Cálculos específicos:', {
            //     conta01: conta01.saldo,
            //     conta0101: conta0101 ? conta0101.saldo : 0,
            //     conta0102: conta0102 ? conta0102.saldo : 0,
            //     conta0103: conta0103 ? conta0103.saldo : 0,
            //     totalReceitasCalculado: totalReceitas,
            //     totalDespesasCalculado: totalDespesas
            // });
        } else {
            // Fallback: calcular baseado em todas as contas se a conta 01 não existir
            for (const plano of planosFiltrados) {
                if (plano.RECEITA_DESPESA === 'R') {
                    totalReceitas += plano.totalReceita;
                } else if (plano.RECEITA_DESPESA === 'D') {
                    totalDespesas += plano.totalDespesa;
                }
            }
            
            // Procurar qualquer plano de nível 1 para resultado operacional
            const planosNivel1 = planosFiltrados.filter(p => p.nivel === 1);
            if (planosNivel1.length > 0) {
                resultadoOperacional = planosNivel1[0].saldo;
            } else {
                resultadoOperacional = totalReceitas - totalDespesas;
            }
        }
        
        // console.log('Processamento concluído:', {
        //     planosComSaldos: planosFiltrados.length,
        //     totalReceitas,
        //     totalDespesas,
        //     resultadoOperacional
        // });
        
        // Organiza planos por hierarquia e ordenar por COD_CONTABIL
        const planosHierarquicos = [];
        
        // Função para adicionar planos e seus filhos
        function adicionarPlanosRecursivamente(codigoPai, nivelAtual) {
            const filhos = planosFiltrados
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
                
                // Chamada para adicionar os filhos deste filho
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