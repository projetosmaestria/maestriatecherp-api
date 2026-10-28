const { QueryTypes, Op, Sequelize } = require("sequelize");
const db_principal = require("../../databases/sq_principal");
const db_financeiro = require("../../databases/sq_financeiro");
const db_publico = require("../../databases/sq_publico");

function getSchemas() {
    return {
        financeiro: db_financeiro.config.database,
        publico: db_publico.config.database,
        principal: db_principal.config.database
    };
}

module.exports.index = async function (req, res) {
    try {
        const schemas = getSchemas();

        const {
            qtxt = '',
            data_inicial = '',
            data_final = '',
            conciliado = 'N',
            origem = 'todas',
            tipo = '',
            conta_id = '',
            offset = 0,
            limit = 10,
            ordem = '[]',
            calcular_saldo_anterior = 'N'
        } = req.query;

        let orderClause = 'GROUP BY MC.CODIGO ORDER BY MC.DATA_CONCILIACAO ASC, MC.DATA_MVTO ASC, MC.CODIGO ASC';

        if (ordem !== '[]') {
            try {
                const orderArray = JSON.parse(ordem);
                if (orderArray.length > 0) {
                    // Só campos e direções conhecidos entram no ORDER BY (o texto vem do navegador)
                    const CAMPOS_ORDEM = ['CODIGO', 'DOCUMENTO', 'DATA_MVTO', 'DATA_CONCILIACAO', 'DATA_CONCILIACAO_FULL', 'N_PLANO', 'N_CLI_FOR', 'N_PAGAR_RECEBER', 'VALOR', 'N_CENTROCUSTO'];
                    const { campo, ordem } = orderArray[0];
                    const coluna = String(campo || '').toUpperCase();
                    if (CAMPOS_ORDEM.includes(coluna)) {
                        orderClause = `GROUP BY MC.CODIGO ORDER BY ${coluna} ${String(ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC'}`;
                    }
                }
            } catch (e) {
                console.error("Erro ao parsear ordenação:", e);
            }
        }

        let whereConditions = ['MC.CODIGO <> 0'];
        let replacements = {};

        // Processar contas selecionadas
        let contaIds = [];
        if (conta_id) {
            contaIds = conta_id.split(',').map(id => id.trim()).filter(id => id !== '');
            if (contaIds.length > 0) {
                // Para consulta preparada, precisamos criar placeholders dinâmicos
                const placeholders = contaIds.map((_, index) => `:contaId${index}`).join(', ');
                whereConditions.push(`MC.CONTA IN (${placeholders})`);
                
                // Adicionar cada valor aos replacements
                contaIds.forEach((id, index) => {
                    replacements[`contaId${index}`] = id;
                });
            }
        }

        // Cálculo do saldo anterior - APENAS para registros conciliados
        let saldoAnterior = 0;
        
        if (calcular_saldo_anterior === 'S' && conciliado === 'S') {
            let saldoAnteriorConditions = ['MC.CODIGO <> 0'];
            let saldoReplacements = {};
            
            // Condições para saldo anterior - incluir filtro de contas
            if (contaIds.length > 0) {
                const placeholders = contaIds.map((_, index) => `:saldoContaId${index}`).join(', ');
                saldoAnteriorConditions.push(`MC.CONTA IN (${placeholders})`);
                
                contaIds.forEach((id, index) => {
                    saldoReplacements[`saldoContaId${index}`] = id;
                });
            }
            
            if (origem === 'R') {
                saldoAnteriorConditions.push('CTM.PAGAR_RECEB = "R"');
            } else if (origem === 'P') {
                saldoAnteriorConditions.push('CTM.PAGAR_RECEB = "P"');
            }
            
            if (tipo === 'C') {
                saldoAnteriorConditions.push('MC.CREDITO_DEBITO = "C"');
            } else if (tipo === 'R') {
                saldoAnteriorConditions.push('MC.CREDITO_DEBITO = "D"');
            }
            
            // Sempre conciliado = 'S' para saldo anterior
            saldoAnteriorConditions.push(`
                MC.DATA_CONCILIACAO IS NOT NULL 
                AND MC.DATA_CONCILIACAO NOT IN ("0000-00-00", "1899-12-30")
                AND MC.CONCILIADO = "S"
            `);
            
            // Se houver data_inicial, calcular saldo anterior até essa data
            if (data_inicial) {
                saldoAnteriorConditions.push('MC.DATA_CONCILIACAO < :data_inicial');
                saldoReplacements.data_inicial = data_inicial;
            }
            
            const saldoWhereClause = saldoAnteriorConditions.join(' AND ');
            
            const saldoQuery = `
                SELECT 
                    MC.CODIGO,
                    MC.CREDITO_DEBITO,
                    MC.VALOR
                FROM ${schemas.financeiro}.mv_conta MC
                LEFT JOIN ${schemas.financeiro}.ct_mvto CM ON CM.CODIGO = MC.CONTA
                LEFT JOIN ${schemas.financeiro}.contas_mvtos CTM ON CTM.MVTO_CONTA = MC.CODIGO
                LEFT JOIN ${schemas.financeiro}.ct_receb CR ON CR.CODIGO = CTM.CT_PAGAR_RECEB
                LEFT JOIN ${schemas.financeiro}.ct_pagar CP ON CP.CODIGO = CTM.CT_PAGAR_RECEB
                LEFT JOIN ${schemas.publico}.cad_clie CC ON CC.CODIGO = CR.CLIENTE
                LEFT JOIN ${schemas.publico}.cad_forn CF ON CF.CODIGO = CP.FORNECEDOR
                LEFT JOIN ${schemas.principal}.plano_financeiro C ON C.CODIGO = MC.CENTRO_CUSTO
                LEFT JOIN ${schemas.principal}.centro_custo U ON U.CODIGO = MC.LIG_ID_CENTROCUSTO
                WHERE ${saldoWhereClause}
                GROUP BY MC.CODIGO
                ORDER BY MC.DATA_CONCILIACAO ASC, MC.DATA_MVTO ASC, MC.CODIGO ASC
            `;
            
            const registrosAnteriores = await db_financeiro.query(saldoQuery, {
                type: QueryTypes.SELECT,
                replacements: saldoReplacements
            });
            
            registrosAnteriores.forEach(registro => {
                const valor = parseFloat(registro.VALOR) || 0;
                if (registro.CREDITO_DEBITO === 'C') {
                    saldoAnterior += valor;
                } else if (registro.CREDITO_DEBITO === 'D') {
                    saldoAnterior -= valor;
                }
            });
        }

        // Condições principais da query - com parênteses corretos para conciliação
        if (qtxt) {
            whereConditions.push(`
                (
                    MC.CODIGO LIKE :qtxt OR
                    COALESCE(CR.DOCUMENTO, CP.DOCUMENTO, '') LIKE :qtxt OR
                    CC.NOME LIKE :qtxt OR
                    CF.RAZAO_SOCIAL LIKE :qtxt OR
                    CM.NOME LIKE :qtxt
                )
            `);
            replacements.qtxt = `%${qtxt}%`;
        }

        if (data_inicial) {
            whereConditions.push('MC.DATA_CONCILIACAO >= :data_inicial');
            replacements.data_inicial = data_inicial;
        }

        if (data_final) {
            whereConditions.push('MC.DATA_CONCILIACAO <= :data_final');
            replacements.data_final = data_final;
        }

        // CORREÇÃO: Adicionar parênteses para agrupar condições de conciliação
        if (conciliado === 'S') {
            whereConditions.push(`
                (
                    MC.DATA_CONCILIACAO IS NOT NULL 
                    AND MC.DATA_CONCILIACAO NOT IN ("0000-00-00", "1899-12-30")
                    AND MC.CONCILIADO = "S"
                )
            `);
        } else if (conciliado === 'N') {
            whereConditions.push(`
                (
                    MC.DATA_CONCILIACAO IS NULL 
                    OR MC.DATA_CONCILIACAO IN ("0000-00-00", "1899-12-30")
                    OR MC.CONCILIADO = "N"
                )
            `);
        }
        // Se conciliado for vazio ou "todos", não adiciona condição

        if (origem === 'R') {
            whereConditions.push('CTM.PAGAR_RECEB = "R"');
        } else if (origem === 'P') {
            whereConditions.push('CTM.PAGAR_RECEB = "P"');
        }

        if (tipo === 'C') {
            whereConditions.push('MC.CREDITO_DEBITO = "C"');
        } else if (tipo === 'R') {
            whereConditions.push('MC.CREDITO_DEBITO = "D"');
        }

        const whereClause = whereConditions.join(' AND ');

        const countQuery = `
            SELECT COUNT(DISTINCT MC.CODIGO) AS total
            FROM ${schemas.financeiro}.mv_conta MC
            LEFT JOIN ${schemas.financeiro}.ct_mvto CM ON CM.CODIGO = MC.CONTA
            LEFT JOIN ${schemas.financeiro}.contas_mvtos CTM ON CTM.MVTO_CONTA = MC.CODIGO
            LEFT JOIN ${schemas.financeiro}.ct_receb CR ON CR.CODIGO = CTM.CT_PAGAR_RECEB
            LEFT JOIN ${schemas.financeiro}.ct_pagar CP ON CP.CODIGO = CTM.CT_PAGAR_RECEB
            LEFT JOIN ${schemas.publico}.cad_extratobanco_linhas Extrato ON Extrato.MV_Conta_ID = MC.CODIGO
            LEFT JOIN ${schemas.publico}.cad_clie CC ON CC.CODIGO = CR.CLIENTE
            LEFT JOIN ${schemas.publico}.cad_forn CF ON CF.CODIGO = CP.FORNECEDOR
            LEFT JOIN ${schemas.principal}.plano_financeiro C ON C.CODIGO = MC.CENTRO_CUSTO
            LEFT JOIN ${schemas.principal}.centro_custo U ON U.CODIGO = MC.LIG_ID_CENTROCUSTO
            WHERE ${whereClause}
        `;

        const [{ total }] = await db_financeiro.query(countQuery, {
            type: QueryTypes.SELECT,
            replacements
        });

        const dataQuery = `
            SELECT 
                MC.CODIGO,
                MC.*,
                CM.NOME AS N_CONTA,
                CONCAT(MC.CENTRO_CUSTO, " / ", C.NOME) AS N_PLANO,
                CONCAT(MC.LIG_ID_CENTROCUSTO, " / ", U.NOME) AS N_CENTROCUSTO,
                IF(MC.CREDITO_DEBITO = "C", MC.VALOR, 0) AS CREDITO,
                IF(MC.CREDITO_DEBITO = "D", MC.VALOR, 0) AS DEBITO,
                DATE_FORMAT(MC.DATA_MVTO, "%Y-%m-%d") AS DATA_MVTO,
                DATE_FORMAT(MC.DATA_CONCILIACAO, "%Y-%m-%d") AS DATA_CONCILIACAO_FULL,
                IF(
                    MC.DATA_CONCILIACAO IS NULL 
                    OR MC.DATA_CONCILIACAO IN ("0000-00-00", "1899-12-30"),
                    NULL,
                    DATE_FORMAT(MC.DATA_CONCILIACAO, "%d/%m/%Y")
                ) AS CONCILIACAO_FORMATADA,
                CASE CTM.PAGAR_RECEB
                    WHEN "R" THEN "RECEBIMENTO"
                    WHEN "P" THEN "PAGAMENTO"
                    ELSE "LANÇAMENTO DIRETO"
                END AS N_PAGAR_RECEBER,
                CASE 
                    WHEN CTM.PAGAR_RECEB = "P" THEN CP.DOCUMENTO
                    WHEN CTM.PAGAR_RECEB = "R" THEN CR.DOCUMENTO
                    ELSE ""
                END AS DOCUMENTO,
                IF(
                    MC.LANCAMENTO_DIRETO <> "S",
                    IF(
                        CTM.PAGAR_RECEB = "R",
                        CONCAT(CC.CODIGO, " / ", CC.NOME),
                        CONCAT(CF.CODIGO, " / ", CF.RAZAO_SOCIAL)
                    ),
                    "LANÇAMENTO DIRETO"
                ) AS N_CLI_FOR
            FROM ${schemas.financeiro}.mv_conta MC
            LEFT JOIN ${schemas.financeiro}.ct_mvto CM ON CM.CODIGO = MC.CONTA
            LEFT JOIN ${schemas.financeiro}.contas_mvtos CTM ON CTM.MVTO_CONTA = MC.CODIGO
            LEFT JOIN ${schemas.financeiro}.ct_receb CR ON CR.CODIGO = CTM.CT_PAGAR_RECEB
            LEFT JOIN ${schemas.financeiro}.ct_pagar CP ON CP.CODIGO = CTM.CT_PAGAR_RECEB
            LEFT JOIN ${schemas.publico}.cad_clie CC ON CC.CODIGO = CR.CLIENTE
            LEFT JOIN ${schemas.publico}.cad_forn CF ON CF.CODIGO = CP.FORNECEDOR
            LEFT JOIN ${schemas.principal}.plano_financeiro C ON C.CODIGO = MC.CENTRO_CUSTO
            LEFT JOIN ${schemas.principal}.centro_custo U ON U.CODIGO = MC.LIG_ID_CENTROCUSTO
            WHERE ${whereClause}
            ${orderClause}
            LIMIT :offset, :limit
        `;

        replacements.offset = Number(offset);
        replacements.limit = Number(limit);

        const data = await db_financeiro.query(dataQuery, {
            type: QueryTypes.SELECT,
            replacements
        });

        res.json({
            success: true,
            total,
            data,
            saldo_anterior: calcular_saldo_anterior === 'S' ? saldoAnterior : 0
        });

    } catch (error) {
        console.error("Erro na conciliação:", error);
        res.status(500).json({
            success: false,
            message: "Erro ao buscar conciliações",
            error: error.message
        });
    }
};

module.exports.conciliar = async function (req, res) { 
    
    try {
        // O ID está na própria URL, não como parâmetro :id
        const url = req.originalUrl;
        const endpoint = '/conciliacoes/conciliar';
        
        // Extrair o ID da URL
        let id = '';
        if (url.includes(endpoint)) {
            id = url.replace(endpoint, '').replace('/api', '');
        }
        
        // Limpar qualquer barra ou parâmetro extra
        id = id.replace('/', '').split('?')[0];
        
        const { data_conciliacao, conciliacao } = req.body;

        // Validar
        if (!id || id === '') {
            return res.status(400).json({
                success: false,
                message: 'ID não encontrado na URL',
                url: url,
                endpoint: endpoint
            });
        }

        if (!data_conciliacao) {
            return res.status(400).json({
                success: false,
                message: 'Data de conciliação é obrigatória'
            });
        }

        // Converter data
        const dataFormatada = new Date(data_conciliacao).toISOString().split('T')[0];
        const conciliacaoValue = conciliacao || 'S';

        // Query para atualizar
        const updateQuery = `
            UPDATE mv_conta 
            SET 
                DATA_CONCILIACAO = :dataFormatada,
                CONCILIADO = :conciliacaoValue
            WHERE CODIGO = :id
        `;

        await db_financeiro.query(updateQuery, {
            type: QueryTypes.UPDATE,
            replacements: {
                id: id,
                dataFormatada: dataFormatada,
                conciliacaoValue: conciliacaoValue
            }
        });

        // Verificar se foi atualizado
        const checkQuery = `SELECT ROW_COUNT() as affectedRows`;
        const checkResult = await db_financeiro.query(checkQuery, {
            type: QueryTypes.SELECT
        });

        const affectedRows = checkResult[0].affectedRows;

        if (affectedRows > 0) {
            res.json({
                success: true,
                message: `Registro ${id} conciliado com sucesso`,
                affectedRows: affectedRows
            });
        } else {
            res.status(404).json({
                success: false,
                message: `Registro ${id} não encontrado`
            });
        }

    } catch (error) {
        console.error('Erro ao conciliar registro:', error);
        res.status(500).json({
            success: false,
            message: "Erro ao conciliar registro",
            error: error.message,
        });
    }
};

module.exports.desconciliar = async function (req, res) { 
    
    try {
        // Extrair o ID da URL
        const url = req.originalUrl;
        const endpoint = '/conciliacoes/desconciliar';
        
        let id = '';
        if (url.includes(endpoint)) {
            id = url.replace(endpoint, '').replace('/api', '');
        }
        
        // Limpar qualquer barra ou parâmetro extra
        id = id.replace('/', '').split('?')[0];
        
        const { desconciliar } = req.body;

        // Validar
        if (!id || id === '') {
            return res.status(400).json({
                success: false,
                message: 'ID não encontrado na URL'
            });
        }

        // Para desconciliação, setar data para '0000-00-00' e conciliado = 'N'
        const dataFormatada = '0000-00-00';
        const conciliacaoValue = 'N';


        // Query para atualizar com '0000-00-00'
        const updateQuery = `
            UPDATE mv_conta 
            SET 
                DATA_CONCILIACAO = :dataFormatada,
                CONCILIADO = :conciliacaoValue
            WHERE CODIGO = :id
        `;

        const result = await db_financeiro.query(updateQuery, {
            type: QueryTypes.UPDATE,
            replacements: {
                id: id,
                dataFormatada: dataFormatada,
                conciliacaoValue: conciliacaoValue
            }
        });

        // Verificar se foi atualizado
        const checkQuery = `SELECT ROW_COUNT() as affectedRows`;
        const checkResult = await db_financeiro.query(checkQuery, {
            type: QueryTypes.SELECT
        });

        const affectedRows = checkResult[0].affectedRows;

        if (affectedRows > 0) {
            res.json({
                success: true,
                message: `Registro ${id} desconciliado com sucesso`,
                affectedRows: affectedRows
            });
        } else {
            res.status(404).json({
                success: false,
                message: `Registro ${id} não encontrado`
            });
        }

    } catch (error) {
        console.error('Erro ao desconciliar registro:', error);
        res.status(500).json({
            success: false,
            message: "Erro ao desconciliar registro",
            error: error.message,
        });
    }
};

const conciliacaoOfxService = require('../../services/financeiro/conciliacao_ofx_service');
const formidable = require('formidable');
const fs = require('fs');

/**
 * Importa arquivo OFX e gera conciliação comparativa
 */
module.exports.importarOfx = async function (req, res) {
    try {
        const isMultipart = req.headers['content-type'] && req.headers['content-type'].includes('multipart/form-data');

        if (isMultipart) {
            const form = new formidable.IncomingForm({ keepExtensions: true });
            form.parse(req, async (err, fields, files) => {
                if (err) {
                    console.error("Erro no upload do OFX:", err);
                    return res.status(400).json({
                        success: false,
                        message: "Erro ao processar arquivo enviado",
                        error: err.message
                    });
                }

                try {
                    const fileObj = files.file || files.arquivo || files.ofx;
                    if (!fileObj) {
                        return res.status(400).json({
                            success: false,
                            message: "Nenhum arquivo enviado no formulário."
                        });
                    }

                    const filePath = fileObj.filepath || fileObj.path;
                    const buffer = fs.readFileSync(filePath);
                    let content = buffer.toString('utf8');

                    // Se detectar charset 1252/latin1, decodificar de acordo
                    if (/CHARSET:(?:1252|CP1252|ISO-8859-1)/i.test(buffer.toString('binary'))) {
                        content = buffer.toString('latin1');
                    }

                    const filename = fileObj.originalFilename || fileObj.name || "extrato.ofx";
                    const contaId = fields.conta_id || fields.contaId || null;

                    const resultado = await conciliacaoOfxService.importarECompararOfx({
                        filename,
                        content,
                        contaId
                    });

                    // Limpar arquivo temporário
                    try { fs.unlinkSync(filePath); } catch (e) {}

                    return res.json({
                        success: true,
                        message: "Arquivo OFX importado e processado com sucesso",
                        ...resultado
                    });
                } catch (procErr) {
                    console.error("Erro ao processar OFX multipart:", procErr);
                    const isDuplicado = procErr.codigo === "OFX_DUPLICADO";
                    return res.status(isDuplicado ? 409 : 500).json({
                        success: false,
                        duplicado: isDuplicado,
                        extrato_id: procErr.extratoId || null,
                        message: procErr.message || "Erro ao processar arquivo OFX",
                        error: procErr.message
                    });
                }
            });
        } else {
            // Processamento via JSON (corpo da requisição)
            const { filename, arquivo, content, conteudo, conta_id, contaId } = req.body || {};
            const finalContent = content || conteudo;
            const finalFilename = filename || arquivo || "extrato.ofx";
            const finalContaId = conta_id || contaId || null;

            if (!finalContent) {
                return res.status(400).json({
                    success: false,
                    message: "Conteúdo do arquivo OFX não informado no corpo da requisição."
                });
            }

            const resultado = await conciliacaoOfxService.importarECompararOfx({
                filename: finalFilename,
                content: finalContent,
                contaId: finalContaId
            });

            return res.json({
                success: true,
                message: "Arquivo OFX importado e processado com sucesso",
                ...resultado
            });
        }
    } catch (error) {
        console.error("Erro ao importar OFX:", error);
        const isDuplicado = error.codigo === "OFX_DUPLICADO";
        return res.status(isDuplicado ? 409 : 500).json({
            success: false,
            duplicado: isDuplicado,
            extrato_id: error.extratoId || null,
            message: error.message || "Erro interno ao importar arquivo OFX",
            error: error.message
        });
    }
};

/**
 * Consulta conciliação de um extrato OFX previamente importado
 */
module.exports.obterOfx = async function (req, res) {
    try {
        const id = req.params.id;
        if (!id) {
            return res.status(400).json({
                success: false,
                message: "ID do extrato não informado."
            });
        }

        const resultado = await conciliacaoOfxService.obterExtratoEComparar(id);
        if (!resultado) {
            return res.status(404).json({
                success: false,
                message: "Extrato não encontrado."
            });
        }

        return res.json({
            success: true,
            ...resultado
        });
    } catch (error) {
        console.error("Erro ao obter extrato OFX:", error);
        return res.status(500).json({
            success: false,
            message: "Erro ao obter extrato OFX",
            error: error.message
        });
    }
};

/**
 * Lista extratos OFX já importados
 */
module.exports.listarOfx = async function (req, res) {
    try {
        const extratos = await conciliacaoOfxService.listarExtratosOfx();
        return res.json({
            success: true,
            extratos
        });
    } catch (error) {
        console.error("Erro ao listar extratos OFX:", error);
        return res.status(500).json({
            success: false,
            message: "Erro ao listar extratos OFX",
            error: error.message
        });
    }
};

/**
 * Busca títulos financeiros em aberto (pagar ou receber) para vinculação
 */
module.exports.buscarTitulosAbertos = async function (req, res) {
    try {
        const { tipo, busca, dt_inicio, dt_fim, dt_vencimento, limit } = req.query;
        const titulos = await conciliacaoOfxService.buscarTitulosAbertos({
            tipo: tipo || "pagar",
            busca: busca || "",
            dtInicio: dt_inicio || dt_vencimento || null,
            dtFim: dt_fim || dt_vencimento || null,
            limit: limit || 500
        });

        return res.json({
            success: true,
            titulos
        });
    } catch (error) {
        console.error("Erro ao buscar títulos abertos para conciliação:", error);
        return res.status(500).json({
            success: false,
            message: "Erro ao buscar títulos abertos",
            error: error.message
        });
    }
};

/**
 * Realiza conciliação em lote dos lançamentos de extrato OFX
 */
module.exports.conciliarLoteOfx = async function (req, res) {
    try {
        const { extrato_id, itens, data_conciliacao } = req.body;
        if (!Array.isArray(itens) || itens.length === 0) {
            return res.status(400).json({
                success: false,
                message: "Nenhum item informado para conciliação."
            });
        }

        const resultado = await conciliacaoOfxService.conciliarLoteOfx({
            extratoId: extrato_id,
            itens,
            dataConciliacao: data_conciliacao || new Date().toISOString().substring(0, 10),
            userId: req.userId
        });

        return res.json({
            success: true,
            ...resultado
        });
    } catch (error) {
        console.error("Erro ao conciliar lote OFX:", error);
        return res.status(500).json({
            success: false,
            message: "Erro ao conciliar lançamentos do extrato OFX",
            error: error.message
        });
    }
};

/**
 * Registra a desvinculação entre lançamentos OFX e títulos
 */
module.exports.desvincularOfx = async function (req, res) {
    try {
        const { extrato_id, bankId, idRegistro, titleId, tipoTitulo, titleList, bankList, itens } = req.body;

        const resultado = await conciliacaoOfxService.desvincularOfx({
            extratoId: extrato_id,
            bankId,
            idRegistro,
            titleId,
            tipoTitulo,
            titleList,
            bankList,
            itens
        });

        return res.json({
            success: true,
            ...resultado
        });
    } catch (error) {
        console.error("Erro ao desvincular lançamento OFX:", error);
        return res.status(500).json({
            success: false,
            message: "Erro ao desvincular lançamento OFX",
            error: error.message
        });
    }
};

const openFinanceService = require('../../services/financeiro/open_finance_service');

/**
 * Aciona manualmente a sincronização de extratos via Open Finance
 */
module.exports.sincronizarOpenFinance = async function (req, res) {
    try {
        const resultado = await openFinanceService.sincronizarExtratosOpenFinance();
        return res.json({
            success: true,
            message: "Sincronização de extratos Open Finance executada.",
            ...resultado
        });
    } catch (error) {
        console.error("Erro ao sincronizar Open Finance manualmente:", error);
        return res.status(500).json({
            success: false,
            message: "Erro ao sincronizar Open Finance: " + error.message,
            error: error.message
        });
    }
};

/**
 * Retorna as contas bancárias habilitadas no Open Finance e o resumo de lançamentos pendentes
 */
module.exports.listarContasOpenFinance = async function (req, res) {
    try {
        const resumo = await openFinanceService.obterResumoContasOpenFinance();
        return res.json({
            success: true,
            ...resumo
        });
    } catch (error) {
        console.error("Erro ao listar contas Open Finance:", error);
        return res.status(500).json({
            success: false,
            message: "Erro ao carregar contas Open Finance: " + error.message,
            error: error.message
        });
    }
};