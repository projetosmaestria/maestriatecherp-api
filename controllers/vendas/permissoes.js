const Op = require('sequelize').Op;
const Permissoes = require('../../models/vendas/permissoes');
const PermissoesLog = require('../../models/vendas/permissoes_log');
const PermissoesFuncoes = require('../../models/vendas/permissoes_funcoes');
const PermissoesItem = require('../../models/vendas/permissoes_item');
const Colaborador = require('../../models/vendas/colaborador');
const PermissoesGrupoUsuario = require('../../models/vendas/permissoes_grupo_usuario');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');

// Conceder, retirar e importar permissões: só supervisor (ou acesso restrito), como "Permissões > Geral" no desktop
function soSupervisor(req, res) {
    if (req.supervisor === 'S' || req.restrito) return false;
    res.status(403).json({ message: 'Somente um supervisor pode alterar as permissões de acesso dos colaboradores.' });
    return true;
}

// Log de alterações do colaborador (além do permissoes_log do desktop)
async function registrarPermissoes(req, codigo, incluidas, excluidas) {
    if (!incluidas.length && !excluidas.length) return;
    const antes = {}; const depois = {};
    if (incluidas.length) { antes.permissoes_incluidas = ''; depois.permissoes_incluidas = incluidas.join(', '); }
    if (excluidas.length) { antes.permissoes_retiradas = ''; depois.permissoes_retiradas = excluidas.join(', '); }
    await auditoria.registrar(req, { tabela: 'cad_vend', entidade: 'Colaborador', registroId: codigo, acao: 'A', antes, depois,
        rotulos: { permissoes_incluidas: 'Permissões incluídas', permissoes_retiradas: 'Permissões retiradas' }, descricao: 'permissões de acesso' });
}

// Obtém o ID do módulo associado ao item_idx da permissão
async function getModuloIdPorItemIdx(itemIdx) {
    try {
        const itemIdxStr = String(itemIdx);
        const funcao = await PermissoesFuncoes.findOne({
            where: { item_idx: itemIdxStr },
            raw: true
        });

        if (funcao) {
            if (funcao.permissoes_item_id) {
                const item = await PermissoesItem.findOne({
                    where: { id: funcao.permissoes_item_id },
                    raw: true
                });
                if (item && item.modulo_id) {
                    return item.modulo_id;
                }
            }
            if (funcao.item_codigo) {
                const item = await PermissoesItem.findOne({
                    where: { opcao: funcao.item_codigo },
                    raw: true
                });
                if (item && item.modulo_id) {
                    return item.modulo_id;
                }
            }
        }

        const itemDireto = await PermissoesItem.findOne({
            where: { opcao: itemIdxStr },
            raw: true
        });
        if (itemDireto && itemDireto.modulo_id) {
            return itemDireto.modulo_id;
        }
    } catch (e) {
        console.error("Erro ao buscar modulo_id para permissão " + itemIdx + ":", e);
    }
    return null;
}

// Consulta as permissões concedidas de um colaborador
module.exports.index = async (req, res) => {
    try {
        const codColaborador = helper.verificarDecodificarPk(req.params.id);
        const colaborador = await Colaborador.findOne({ where: { codigo: codColaborador } });
        
        if (colaborador) {
            const permissoes = await Permissoes.findAll({
                where: { colaborador: codColaborador },
                raw: true
            });

            // Mapeia o resultado com propriedades padronizadas
            const resultado = permissoes.map(p => ({
                codigo: helper.verificarCodificarPk(p.codigo),
                opcoes: p.operacoes,
                operacoes: p.operacoes,
                vendedor: helper.verificarCodificarPk(p.colaborador),
                colaborador: helper.verificarCodificarPk(p.colaborador)
            }));

            return res.json(resultado);
        } else {
            return res.status(404).send({ message: 'Colaborador não encontrado' });
        }
    } catch (erro) {
        return res.status(500).send({ erro: erro.message });
    }
};

// Importa permissões do grupo de usuário para o colaborador
module.exports.importar = async (req, res) => {
    if (soSupervisor(req, res)) return;
    try {
        const codColaborador = helper.verificarDecodificarPk(req.params.id);
        const colaborador = await Colaborador.findOne({ where: { codigo: codColaborador } });
        
        if (!colaborador) {
            return res.status(404).send({ message: 'Colaborador não encontrado' });
        }

        const perm_grupo = await PermissoesGrupoUsuario.findAll({ where: { grupo_usuario_id: colaborador.grupo_usuario_id } });
        
        // Remove permissões atuais antes de importar novas
        const anteriores = (await Permissoes.findAll({ where: { colaborador: codColaborador }, raw: true })).map((p) => p.operacoes);
        await Permissoes.destroy({ where: { colaborador: codColaborador } });

        const bulk_permissoes = [];
        perm_grupo.forEach(perm => {
            bulk_permissoes.push({
                colaborador: codColaborador,
                operacoes: perm.operacoes
            });
        });

        if (bulk_permissoes.length > 0) {
            await Permissoes.bulkCreate(bulk_permissoes);
        }
        const novas = bulk_permissoes.map((p) => p.operacoes);
        await registrarPermissoes(req, codColaborador, novas.filter((p) => !anteriores.includes(p)), anteriores.filter((p) => !novas.includes(p)));

        return res.send({ message: 'Permissões importadas com sucesso' });
    } catch (erro) {
        return res.status(500).send({ erro: erro.message });
    }
};

// Concede permissões criando os registros na tabela permissoes e registrando log
module.exports.create = async (req, res) => {
    if (soSupervisor(req, res)) return;
    try {
        const itensParaCriar = [];
        const codAlterador = helper.verificarDecodificarPk(req.userId || req.body.alterado_pelo_vendedor || 0);

        // Processa requisição enviada como array de objetos
        if (Array.isArray(req.body)) {
            req.body.forEach(item => {
                const codVendedor = helper.verificarDecodificarPk(item.vendedor || item.colaborador);
                const opcao = item.opcoes || item.operacoes || item.item_idx;
                if (codVendedor && opcao) {
                    itensParaCriar.push({
                        colaborador: codVendedor,
                        operacoes: String(opcao)
                    });
                }
            });
        }
        // Processa requisição com objeto contendo lista ou item único
        else if (req.body && (req.body.vendedor || req.body.colaborador)) {
            const codVendedor = helper.verificarDecodificarPk(req.body.vendedor || req.body.colaborador);
            const opcoes = req.body.permissoes || req.body.opcoes || req.body.operacoes || req.body.item_idx;

            if (Array.isArray(opcoes)) {
                opcoes.forEach(opcao => {
                    if (opcao) {
                        itensParaCriar.push({
                            colaborador: codVendedor,
                            operacoes: String(opcao)
                        });
                    }
                });
            } else if (opcoes) {
                itensParaCriar.push({
                    colaborador: codVendedor,
                    operacoes: String(opcoes)
                });
            }
        }

        if (itensParaCriar.length === 0) {
            return res.status(400).send({ message: 'Dados inválidos para criação de permissão.' });
        }

        // Insere apenas as permissões inexistentes para evitar duplicidades e grava log
        const criados = [];
        const dataAtual = new Date();

        for (const item of itensParaCriar) {
            const existe = await Permissoes.findOne({
                where: {
                    colaborador: item.colaborador,
                    operacoes: item.operacoes
                }
            });

            if (!existe) {
                const nova = await Permissoes.create(item);
                criados.push(nova);

                // Busca o ID do módulo da permissão concedida
                const moduloId = await getModuloIdPorItemIdx(item.operacoes);

                // Grava o registro de log da concessão
                await PermissoesLog.create({
                    vendedor: item.colaborador,
                    alterado_pelo_vendedor: codAlterador,
                    opcoes: '',
                    opcoes_excluida: null,
                    opcoes_incluida: item.operacoes,
                    modulo_id: moduloId,
                    data: dataAtual,
                    grupo_usuario_id: null
                });
            }
        }

        const porColaborador = {};
        criados.forEach((c) => { (porColaborador[c.colaborador] = porColaborador[c.colaborador] || []).push(c.operacoes); });
        for (const [cod, lista] of Object.entries(porColaborador)) await registrarPermissoes(req, cod, lista, []);

        return res.json({
            message: `${criados.length} permissão(ões) concedida(s) com sucesso.`,
            criados: criados
        });
    } catch (err) {
        return res.status(500).send({
            message: "Erro ao criar permissão(ões): " + err.message
        });
    }
};

// Revoga permissões excluindo os registros da tabela permissoes e registrando log
module.exports.delete = async (req, res) => {
    if (soSupervisor(req, res)) return;
    try {
        let codVendedor = null;
        let listaOpcoes = [];
        const codAlterador = helper.verificarDecodificarPk(req.userId || (req.body && req.body.alterado_pelo_vendedor) || (req.query && req.query.alterado_pelo_vendedor) || 0);
        const dataAtual = new Date();

        // Identifica parâmetros passados na rota (/permissoes/:vendedor/:opcoes)
        if (req.params.vendedor && req.params.opcoes) {
            codVendedor = helper.verificarDecodificarPk(req.params.vendedor);
            listaOpcoes = req.params.opcoes.split(',').map(s => s.trim()).filter(Boolean);
        }
        // Identifica parâmetros passados no corpo da requisição
        else if (req.body && (req.body.vendedor || req.body.colaborador)) {
            codVendedor = helper.verificarDecodificarPk(req.body.vendedor || req.body.colaborador);
            const opcoes = req.body.opcoes || req.body.operacoes || req.body.permissoes || req.body.item_idx;
            if (Array.isArray(opcoes)) {
                listaOpcoes = opcoes.map(String);
            } else if (opcoes) {
                listaOpcoes = String(opcoes).split(',').map(s => s.trim()).filter(Boolean);
            }
        }
        // Identifica parâmetros passados na query string
        else if (req.query && (req.query.vendedor || req.query.colaborador)) {
            codVendedor = helper.verificarDecodificarPk(req.query.vendedor || req.query.colaborador);
            const opcoes = req.query.opcoes || req.query.operacoes || req.query.permissoes || req.query.item_idx;
            if (Array.isArray(opcoes)) {
                listaOpcoes = opcoes.map(String);
            } else if (opcoes) {
                listaOpcoes = String(opcoes).split(',').map(s => s.trim()).filter(Boolean);
            }
        }

        // Executa exclusão por vendedor e opções selecionadas com gravação de log
        if (codVendedor && listaOpcoes.length > 0) {
            // Grava o log de cada permissão removida
            for (const opcao of listaOpcoes) {
                const moduloId = await getModuloIdPorItemIdx(opcao);

                await PermissoesLog.create({
                    vendedor: codVendedor,
                    alterado_pelo_vendedor: codAlterador,
                    opcoes: opcao,
                    opcoes_excluida: opcao,
                    opcoes_incluida: null,
                    modulo_id: moduloId,
                    data: dataAtual,
                    grupo_usuario_id: null
                });
            }

            const num = await Permissoes.destroy({
                where: {
                    colaborador: codVendedor,
                    operacoes: { [Op.in]: listaOpcoes }
                }
            });
            if (num) await registrarPermissoes(req, codVendedor, [], listaOpcoes);

            return res.json({
                message: `${num} permissão(ões) removida(s) com sucesso.`,
                removidos: num
            });
        }

        // Executa exclusão padrão por chave primária com gravação de log
        if (req.params.id) {
            const list_ids = req.params.id.split(',').map(val => helper.verificarDecodificarPk(val.trim()));

            const permissoesEncontradas = await Permissoes.findAll({
                where: { codigo: { [Op.in]: list_ids } },
                raw: true
            });

            for (const p of permissoesEncontradas) {
                const vPk = helper.verificarDecodificarPk(p.colaborador);
                const opcao = p.operacoes;
                const moduloId = await getModuloIdPorItemIdx(opcao);

                await PermissoesLog.create({
                    vendedor: vPk,
                    alterado_pelo_vendedor: codAlterador,
                    opcoes: opcao,
                    opcoes_excluida: opcao,
                    opcoes_incluida: null,
                    modulo_id: moduloId,
                    data: dataAtual,
                    grupo_usuario_id: null
                });
            }

            const num = await Permissoes.destroy({
                where: { codigo: { [Op.in]: list_ids } }
            });
            const porVendedor = {};
            permissoesEncontradas.forEach((p) => { (porVendedor[p.colaborador] = porVendedor[p.colaborador] || []).push(p.operacoes); });
            for (const [cod, lista] of Object.entries(porVendedor)) await registrarPermissoes(req, cod, [], lista);

            if (num > 0) {
                return res.json({
                    message: `Permissão(ões) ${req.params.id} removida(s).`,
                    removidos: num
                });
            } else {
                return res.json({
                    message: `Permissão(ões) ${req.params.id} não encontrada(s)!`,
                    removidos: 0
                });
            }
        }

        return res.status(400).send({ message: 'Parâmetros insuficientes para remoção de permissões.' });
    } catch (err) {
        return res.status(500).send({
            message: "Erro na remoção da(s) permissão(ões): " + err.message
        });
    }
};
