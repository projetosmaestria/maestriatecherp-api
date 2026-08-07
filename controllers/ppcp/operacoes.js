const Op = require('sequelize').Op;
const Operacoes = require('../../models/ppcp/operacoes');
const ItemOperacao = require('../../models/ppcp/itemoperacao');
const helper = require('../../utils/helper.util');

module.exports.index = async function (req, res) {
	if (typeof req.query.offset === 'undefined') {
		var offset = 0;
	} else {
		var offset = parseInt(req.query.offset);
	}
	if (typeof req.query.limit === 'undefined') {
		var limit = 100;
	} else {
		var limit = parseInt(req.query.limit);
	}
	var campo = "codigo";
	var ordem = "desc";
	if (typeof req.query.ordem !== 'undefined') {
		var req_ordem = JSON.parse(req.query.ordem);
		if (typeof req_ordem[0].campo !== 'undefined') {
			campo = req_ordem[0].campo;
		}
		if (typeof req_ordem[0].ordem !== 'undefined') {
			var ordem = req_ordem[0].ordem;
		}
	}
	var where = [];
	if (typeof req.query.texto !== 'undefined' && req.query.texto != '') {
		where.push({ [Op.or]: { codigo: { [Op.like]: `%${helper.verificarDecodificarPk(req.query.texto)}%` } } });
	}
	if (typeof req.query.cod_produto !== 'undefined' && req.query.cod_produto != '') {
		where.push({ cod_produto: helper.verificarDecodificarPk(req.query.cod_produto) });
	}

	let operacoes = null;
	if (limit == -1)
		operacoes = await Operacoes.findAll({ where: where, order: [[campo, ordem]] });
	else
		operacoes = await Operacoes.findAll({ where: where, offset: offset, limit: limit, order: [[campo, ordem]] });

	res.json({ "data": operacoes });
}

module.exports.read = async function (req, res) {
    const operacao = await Operacoes.findOne({
        where: { codigo: helper.verificarDecodificarPk(req.params.id) }
    });
    res.json(operacao);
};

module.exports.create = async function (req, res) {
	if (req.body.cod_produto) {
		req.body.cod_produto = helper.verificarDecodificarPk(req.body.cod_produto);
	}
	const operacao = await Operacoes.create(req.body);
	res.json(operacao);
}

module.exports.update = async function (req, res) {
	const id = req.params.id;

	const foundItem = await Operacoes.findOne({ where: { codigo: helper.verificarDecodificarPk(id) } });
	if (!foundItem) {
		res.send({
			message: `Operação ${id} não encontrada.`
		});
	}
	if (req.body.cod_produto) {
		req.body.cod_produto = helper.verificarDecodificarPk(req.body.cod_produto);
	}
	await foundItem.update(req.body)
		.then(num => {
			if (num) {
				res.send({
					message: `Operação ${id} atualizada.`
				});
			} else {
				res.send({
					message: `Operação ${id} não foi encontrada ou algum dado não pôde ser alterado!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na atualização da operação " + id
			});
		});
}

module.exports.delete = async function (req, res) {
	const id = req.params.id;
	var list_ids = [];

	id.split(',').forEach(function (value) {
		list_ids.push(helper.verificarDecodificarPk(value));
	});

	await Operacoes.destroy({ where: { codigo: { [Op.in]: list_ids } } })
		.then(num => {
			if (num > 0) {
				res.send({
					message: `Operação(ões) ${id} removida(s).`
				});
			} else {
				res.send({
					message: `Operação(ões) ${id} não encontrada(s)!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na remoção da(s) operação(ões) " + id
			});
		});
}

module.exports.salvarRoteiroEItens = async function(produtoId, etapas) {
    if (!etapas || !Array.isArray(etapas) || etapas.length === 0) {
        return;
    }
    
    // Busca se já existe um roteiro para o produto no setor padrão
    let operacaoItem = await Operacoes.findOne({
        where: {
            cod_produto: produtoId,
            roteiro: 1,
            setor: 1
        }
    });

    if (operacaoItem) {
        const dec_op_item_id = helper.verificarDecodificarPk(operacaoItem.codigo);
        await ItemOperacao.destroy({
            where: {
                operacao: dec_op_item_id
            }
        });
    } else {
        operacaoItem = await Operacoes.create({
            cod_produto: produtoId,
            roteiro: 1,
            setor: 1
        });
    }

    const operacaoItemId = helper.verificarDecodificarPk(operacaoItem.codigo);

    for (const etapa of etapas) {
        if (etapa) {
            let descricao = '';
            let cod_celula_ter = 1;

            if (typeof etapa === 'object') {
                descricao = (etapa.name || '').trim();
                cod_celula_ter = parseInt(etapa.cod_celula_ter, 10) || 1;
                
                // Valida se o formato do nome ainda contém o código no início
                const match = descricao.match(/^([0-9]+)\s*-\s*(.*)$/);
                if (match) {
                    const codExtraido = parseInt(match[1].trim(), 10);
                    if (!isNaN(codExtraido)) {
                        cod_celula_ter = codExtraido;
                    }
                    descricao = match[2].trim();
                }
            } else if (typeof etapa === 'string' && etapa.trim() !== '') {
                descricao = etapa.trim();
                const match = descricao.match(/^([0-9]+)\s*-\s*(.*)$/);
                if (match) {
                    const codExtraido = parseInt(match[1].trim(), 10);
                    if (!isNaN(codExtraido)) {
                        cod_celula_ter = codExtraido;
                    }
                    descricao = match[2].trim();
                }
            }

            if (descricao !== '') {
                await ItemOperacao.create({
                    operacao: operacaoItemId,
                    descricao: descricao,
                    tempo_prev: '00:01:00',
                    cod_recurso: 1,
                    cod_celula_ter: cod_celula_ter,
                    ferramenta: 0
                });
            }
        }
    }
};

// Consulta e monta os dados completos das operações ativas para o painel estilo Kanban e Lista
module.exports.painel = async function (req, res) {
    try {
        const dbProducao = require('../../databases/sq_producao');
        const Produto = require('../../models/compra/produto');
        const Pedido = require('../../models/vendas/pedido');
        const Projeto = require('../../models/geral/projeto');
        const Colaborador = require('../../models/vendas/colaborador');

        // Busca todas as células de trabalho
        const [celulasDb] = await dbProducao.query(
            `SELECT CODIGO, NOME FROM celulas_trab ORDER BY NOME ASC;`
        );

        // Limita a busca das últimas operações para alta performance (padrão 500)
        let limitVal = parseInt(req.query.limit || 500);
        let limitClause = (limitVal > 0 && limitVal <= 2000) ? `LIMIT ${limitVal}` : 'LIMIT 500';

        // Monta a consulta de operações de produção otimizada
        const queryOps = `
            SELECT 
                op.ID,
                op.PRODUCAO,
                op.COD_BARRAS,
                op.SEQUENCIA,
                op.DESCRICAO,
                op.SITUACAO,
                op.TEMPO_PREV,
                op.COD_RECURSO,
                op.COD_CELULA_TER,
                op.DATA_INICIO,
                op.DATA_FIM,
                p.COD_PRODUCAO,
                p.PRODUTO,
                p.QUANTIDADE,
                p.INICIO AS OP_INICIO,
                p.PREVISAO AS OP_PREVISAO,
                p.SITUACAO AS OP_SITUACAO,
                p.TERMINO AS OP_TERMINO,
                p.PRODUCAO_USUARIO_ID,
                c.NOME AS CELULA_NOME,
                r.NOME AS RECURSO_NOME
            FROM operacao_producao op
            LEFT JOIN producoes p ON p.CODIGO = op.PRODUCAO
            LEFT JOIN celulas_trab c ON c.CODIGO = op.COD_CELULA_TER
            LEFT JOIN recursos r ON r.CODIGO = op.COD_RECURSO
            ORDER BY op.ID DESC
            ${limitClause};
        `;

        const [rowsOps] = await dbProducao.query(queryOps);

        if (!rowsOps || rowsOps.length === 0) {
            return res.json({
                success: true,
                celulas: celulasDb || [],
                data: [],
                summary: { total: 0, programado: 0, em_andamento: 0, finalizado: 0, atrasado: 0 }
            });
        }

        // Mapeia produções e busca vínculos com pedidos
        const producaoIds = [...new Set(rowsOps.map(row => row.PRODUCAO).filter(Boolean))];
        let pedProdMap = {};

        if (producaoIds.length > 0) {
            const [pedProds] = await dbProducao.query(
                `SELECT PRODUCAO, PEDIDO FROM ped_prod WHERE PRODUCAO IN (?)`,
                { replacements: [producaoIds] }
            );
            (pedProds || []).forEach(pp => {
                pedProdMap[pp.PRODUCAO] = pp.PEDIDO;
            });
        }

        // Busca dados dos produtos no banco principal
        const produtoIds = [...new Set(rowsOps.map(row => row.PRODUTO).filter(Boolean))];
        let produtosMap = {};
        if (produtoIds.length > 0) {
            const produtos = await Produto.findAll({
                where: { codigo: { [Op.in]: produtoIds } },
                attributes: ['codigo', 'descricao'],
                raw: true
            });
            (produtos || []).forEach(p => {
                produtosMap[p.codigo] = p.descricao;
            });
        }

        // Busca pedidos para obter códigos de projeto e vendedores/responsáveis
        const pedidoCodigos = [...new Set(Object.values(pedProdMap).filter(Boolean))];
        let pedidoMap = {};
        let pedidoVendedorMap = {};
        let projetoIds = [];
        if (pedidoCodigos.length > 0) {
            const pedidos = await Pedido.findAll({
                where: { codigo: { [Op.in]: pedidoCodigos } },
                attributes: ['codigo', 'id_projeto', 'vendedor_id'],
                raw: true
            });
            (pedidos || []).forEach(p => {
                pedidoMap[p.codigo] = p.id_projeto;
                pedidoVendedorMap[p.codigo] = p.vendedor_id;
                if (p.id_projeto) projetoIds.push(p.id_projeto);
            });
        }

        // Busca projetos
        let projetosMap = {};
        if (projetoIds.length > 0) {
            // Consulta os projetos referentes aos pedidos mapeados utilizando id_projeto
            const projetos = await Projeto.findAll({
                where: { id_projeto: { [Op.in]: [...new Set(projetoIds)] } },
                attributes: ['id_projeto', 'descricao'],
                raw: true
            });
            (projetos || []).forEach(proj => {
                projetosMap[proj.id_projeto] = proj.descricao;
            });
        }

        // Busca colaboradores/usuários responsáveis das produções e pedidos
        const usuarioIdsFromOps = rowsOps.map(row => row.PRODUCAO_USUARIO_ID).filter(Boolean);
        const usuarioIdsFromPeds = Object.values(pedidoVendedorMap).filter(Boolean);
        const todosUsuarioIds = [...new Set([...usuarioIdsFromOps, ...usuarioIdsFromPeds])];
        let colaboradoresMap = {};

        if (todosUsuarioIds.length > 0) {
            const colaboradores = await Colaborador.findAll({
                where: { codigo: { [Op.in]: todosUsuarioIds } },
                attributes: ['codigo', 'nome', 'apelido'],
                raw: true
            });
            (colaboradores || []).forEach(c => {
                colaboradoresMap[c.codigo] = (c.apelido && c.apelido.trim() !== '') ? c.apelido : c.nome;
            });
        }

        const agora = new Date();

        // Processa cada linha de operação formatando o status e metadados
        const operacoesFormatadas = rowsOps.map(row => {
            const numPedido = pedProdMap[row.PRODUCAO] || null;
            const idProjeto = numPedido ? pedidoMap[numPedido] : null;
            const nomeProjeto = idProjeto ? (projetosMap[idProjeto] || `PROJ-${idProjeto}`) : 'SEM PROJETO';

            const codCel = row.COD_CELULA_TER || 1;
            const strCelCode = 'CEL' + String(codCel).padStart(2, '0');
            const strCelName = row.CELULA_NOME || `Célula ${String(codCel).padStart(2, '0')}`;

            let sitBruta = String(row.SITUACAO || '').toUpperCase().trim();
            const temDataFim = row.DATA_FIM && !isNaN(new Date(row.DATA_FIM).getTime());
            const isFinalizada = sitBruta === 'FINALIZADA' || sitBruta === 'FINALIZADO' || sitBruta === 'CONCLUÍDA' || sitBruta === 'CONCLUIDA' || sitBruta === 'CONCLUIDO' || sitBruta === 'FIM' || temDataFim;

            // Data limite de previsão (OP_PREVISAO)
            const dataPrevisao = row.OP_PREVISAO ? new Date(row.OP_PREVISAO) : null;
            const estaAtrasado = !isFinalizada && dataPrevisao && !isNaN(dataPrevisao.getTime()) && dataPrevisao < agora;

            let statusCalculado = 'PROGRAMADO';
            if (isFinalizada) {
                statusCalculado = 'FINALIZADO';
            } else if (estaAtrasado) {
                statusCalculado = 'ATRASADO';
            } else if (sitBruta === 'EM ANDAMENTO' || sitBruta === 'EM_ANDAMENTO' || sitBruta === 'INICIADA' || sitBruta === 'INICIADO' || row.DATA_INICIO) {
                statusCalculado = 'EM_ANDAMENTO';
            } else {
                statusCalculado = 'PROGRAMADO';
            }

            const dataInicioVal = row.DATA_INICIO ? new Date(row.DATA_INICIO) : (row.OP_INICIO ? new Date(row.OP_INICIO) : null);
            const dataFimVal = row.DATA_FIM ? new Date(row.DATA_FIM) : (row.OP_TERMINO ? new Date(row.OP_TERMINO) : null);

            // Identifica o colaborador responsável pela ordem de produção (ou pedido)
            const idColabResp = row.PRODUCAO_USUARIO_ID || (numPedido ? pedidoVendedorMap[numPedido] : null);
            const nomeResponsavel = idColabResp ? (colaboradoresMap[idColabResp] || row.RECURSO_NOME || 'Não atribuído') : (row.RECURSO_NOME || 'Não atribuído');

            return {
                id: helper.verificarCodificarPk(row.ID),
                codigo_original: row.ID,
                cell: strCelCode,
                cellId: codCel,
                cellName: strCelName,
                priority: row.SEQUENCIA || 1,
                code: row.COD_BARRAS || `OP-${row.PRODUCAO}`,
                name: row.DESCRICAO || produtosMap[row.PRODUTO] || `Operação ${row.ID}`,
                status: statusCalculado,
                worker: nomeResponsavel,
                startTime: dataInicioVal,
                endTime: statusCalculado === 'FINALIZADO' ? dataFimVal : null,
                projeto: nomeProjeto,
                idProjeto: idProjeto,
                pedido: numPedido ? String(numPedido) : '-',
                ordemProducao: row.COD_PRODUCAO ? `OP-${row.COD_PRODUCAO}` : `OP-${row.PRODUCAO}`,
                dataProgramada: row.OP_INICIO ? new Date(row.OP_INICIO) : agora
            };
        });

        // Contabiliza resumo dos cards
        const summary = {
            total: operacoesFormatadas.length,
            programado: operacoesFormatadas.filter(o => o.status === 'PROGRAMADO').length,
            em_andamento: operacoesFormatadas.filter(o => o.status === 'EM_ANDAMENTO').length,
            finalizado: operacoesFormatadas.filter(o => o.status === 'FINALIZADO').length,
            atrasado: operacoesFormatadas.filter(o => o.status === 'ATRASADO').length
        };

        res.json({
            success: true,
            celulas: celulasDb || [],
            summary: summary,
            data: operacoesFormatadas
        });
    } catch (err) {
        console.error('[OPERACOES CONTROLLER] Erro ao listar painel:', err);
        res.status(500).json({ success: false, message: 'Erro ao carregar dados do painel.', error: err.message });
    }
};

// Executa o apontamento em lote das operações selecionadas
module.exports.apontamentoLote = async function (req, res) {
    try {
        const dbProducao = require('../../databases/sq_producao');
        const { ids, tipo, observacao } = req.body;

        if (!ids || !Array.isArray(ids) || ids.length === 0) {
            return res.status(400).json({ success: false, message: 'Nenhuma operação selecionada.' });
        }

        const idsDecodificados = ids.map(id => helper.verificarDecodificarPk(id));

        let novaSituacao = 'EM ANDAMENTO';
        if (tipo === 'PAUSA') novaSituacao = 'PAUSADO';
        if (tipo === 'FIM') novaSituacao = 'FINALIZADA';

        const dataAtual = new Date();
        const pad = (n) => String(n).padStart(2, '0');
        const dataStr = `${dataAtual.getFullYear()}-${pad(dataAtual.getMonth() + 1)}-${pad(dataAtual.getDate())} ${pad(dataAtual.getHours())}:${pad(dataAtual.getMinutes())}:${pad(dataAtual.getSeconds())}`;

        // Atualiza a situação na tabela operacao_producao
        if (tipo === 'INICIO') {
            // Bloqueia o apontamento de início para operações que já foram iniciadas ou estão em andamento
            const [opsJaIniciadas] = await dbProducao.query(
                `SELECT ID FROM operacao_producao WHERE ID IN (?) AND (UPPER(TRIM(SITUACAO)) IN ('EM ANDAMENTO', 'EM_ANDAMENTO', 'INICIADA', 'INICIADO') OR DATA_INICIO IS NOT NULL)`,
                { replacements: [idsDecodificados] }
            );

            if (opsJaIniciadas && opsJaIniciadas.length > 0) {
                return res.status(400).json({
                    success: false,
                    message: `Não é possível apontar Início para operações que já estão em andamento (${opsJaIniciadas.length} operação(ões) selecionada(s)).`
                });
            }

            await dbProducao.query(
                `UPDATE operacao_producao SET SITUACAO = ?, DATA_INICIO = ? WHERE ID IN (?)`,
                { replacements: [novaSituacao, dataStr, idsDecodificados] }
            );
        } else if (tipo === 'FIM') {
            await dbProducao.query(
                `UPDATE operacao_producao SET SITUACAO = ?, DATA_FIM = ? WHERE ID IN (?)`,
                { replacements: [novaSituacao, dataStr, idsDecodificados] }
            );
        } else {
            await dbProducao.query(
                `UPDATE operacao_producao SET SITUACAO = ? WHERE ID IN (?)`,
                { replacements: [novaSituacao, idsDecodificados] }
            );
        }

        // Insere os registros de log de apontamento para cada operação
        for (const opId of idsDecodificados) {
            const [opRow] = await dbProducao.query(
                `SELECT PRODUCAO, COD_BARRAS, OPERACAO, TEMPO_PREV FROM operacao_producao WHERE ID = ? LIMIT 1`,
                { replacements: [opId] }
            );

            if (opRow && opRow.length > 0) {
                const itemOp = opRow[0];
                const dataFormatada = dataStr.slice(0, 10);
                const horaFormatada = dataStr.slice(11, 19);

                await dbProducao.query(
                    `INSERT INTO apontamento (PRODUCAO, ITEM, COD_BARRAS, OPERACAO, DATA_INICIO, HORA_INICIO, SITUACAO, OPERACAO_PRODUCAO_ID)
                     VALUES (?, 1, ?, ?, ?, ?, ?, ?)`,
                    {
                        replacements: [
                            itemOp.PRODUCAO,
                            itemOp.COD_BARRAS || '',
                            itemOp.OPERACAO || 0,
                            dataFormatada,
                            horaFormatada,
                            novaSituacao,
                            opId
                        ]
                    }
                );
            }
        }

        res.json({ success: true, message: `Apontamento em lote (${tipo}) realizado com sucesso para ${ids.length} operações.` });
    } catch (err) {
        console.error('[OPERACOES CONTROLLER] Erro no apontamento em lote:', err);
        res.status(500).json({ success: false, message: 'Erro ao executar apontamento em lote.', error: err.message });
    }
};

