const { Op } = require('sequelize');
const CaixaCarrinho = require('../../models/vendas/caixa_carrinho');
const CaixaCarrinhoHistorico = require('../../models/vendas/caixa_carrinho_historico');
const Colaborador = require('../../models/vendas/colaborador');
const Pedido = require('../../models/vendas/pedido');
const MovimentoProOrca = require('../../models/vendas/movimento_pro_orca');
const database = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const { QueryTypes } = require('sequelize');
const filiais = require('../../utils/filiais_usuario');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const catalogoFiltros = require('../../controllers/vendas/caixa_carrinho_filtros');

// Erro de regra (422) ou de registro não encontrado (404): o controller responde com este status
function erroComStatus(mensagem, status) {
    const erro = new Error(mensagem);
    erro.status = status;
    return erro;
}

// No cadastro só se alterna entre Livre e Manutenção; "Em uso" e "Aguardando conferência" vêm da separação (vincular/desvincular)
const SITUACOES_CADASTRO = ['L', 'M'];

function normalizarSituacao(sit) {
    if (!sit) return 'L';
    const s = String(sit).trim().toUpperCase();
    if (s === 'LIVRE' || s === 'L') return 'L';
    if (s === 'EM_USO' || s === 'U') return 'U';
    if (s === 'MANUTENCAO' || s === 'M') return 'M';
    if (s === 'AGUARDANDO_CONFERENCIA' || s === 'AC') return 'AC';
    return s;
}

async function enriquecerDadosCaixa(caixaInstance) {
    if (!caixaInstance) return null;
    const dados = typeof caixaInstance.toJSON === 'function' ? caixaInstance.toJSON() : { ...caixaInstance };

    // 1. Dados do colaborador vinculado
    if (dados.usuario_atual_id && dados.usuario_atual_id > 0) {
        try {
            const usuario = await Colaborador.findOne({
                where: { codigo: dados.usuario_atual_id },
                attributes: ['codigo', 'nome', 'apelido']
            });
            dados.usuario_atual = usuario ? usuario.dataValues : null;
        } catch (_) {
            dados.usuario_atual = null;
        }
    } else {
        dados.usuario_atual = null;
    }

    // 2. Dados do pedido vinculado (direto no caixa ou no último movimento em aberto/aguardando liberação).
    // A situação do carrinho manda: livre (L) ou em manutenção (M) não herda pedido nem separador de movimentos
    // antigos — eles continuam "A"/"AL" depois da conferência ou da liberação manual e deixavam o carrinho "ocupado".
    const sitAtual = normalizarSituacao(dados.situacao);
    let pedidoId = dados.pedido_atual_id;
    let ultimoMovimento = null;
    if (sitAtual === 'U' || sitAtual === 'AC') try {
        ultimoMovimento = await MovimentoProOrca.findOne({
            where: {
                caixa_id: dados.id,
                situacao: { [Op.in]: ['A', 'AL'] }
            },
            order: [['id', 'DESC']]
        });
        if (!pedidoId && ultimoMovimento && ultimoMovimento.orcamento_id) {
            pedidoId = ultimoMovimento.orcamento_id;
        }
    } catch (_) {}

    if (pedidoId && pedidoId > 0) {
        dados.pedido_id = pedidoId;
        try {
            const ped = await Pedido.findOne({
                where: { codigo: pedidoId },
                attributes: ['codigo', 'id_interna', 'cliente']
            });
            dados.pedido = ped ? ped.dataValues : { codigo: pedidoId };
        } catch (_) {
            dados.pedido = { codigo: pedidoId };
        }
    } else {
        dados.pedido = null;
    }

    // Se usuário não estava no caixa mas estava no último movimento
    if (!dados.usuario_atual && ultimoMovimento && ultimoMovimento.separacao_usuario_id) {
        try {
            const usuarioMov = await Colaborador.findOne({
                where: { codigo: ultimoMovimento.separacao_usuario_id },
                attributes: ['codigo', 'nome', 'apelido']
            });
            if (usuarioMov) {
                dados.usuario_atual = usuarioMov.dataValues;
            }
        } catch (_) {}
    }

    // 3. Identifica a fase do carrinho
    const sitNorm = normalizarSituacao(dados.situacao);
    const emConferenciaLiberacao = sitNorm === 'AC';
    
    let faseDescricao = 'Livre';
    if (emConferenciaLiberacao) {
        faseDescricao = 'Aguardando conferência e liberação';
    } else if (sitNorm === 'U') {
        faseDescricao = 'Em separação';
    } else if (sitNorm === 'M') {
        faseDescricao = 'Em manutenção';
    }

    // 4. Determina se o carrinho está ocupado ou livre
    const estaOcupado = emConferenciaLiberacao ||
                        sitNorm === 'U' ||
                        (dados.usuario_atual != null) ||
                        (dados.pedido != null) ||
                        (dados.pedido_atual_id != null && dados.pedido_atual_id > 0);

    dados.esta_ocupado = estaOcupado;
    dados.fase_conferencia_liberacao = emConferenciaLiberacao;
    dados.fase = faseDescricao;
    dados.status_ocupacao = estaOcupado ? "Carrinho Ocupado" : "Carrinho livre";

    return dados;
}

const ORDENACOES_SQL = {
    id: 'cc.id', codigo: 'cc.codigo', nome: 'cc.nome', situacao: 'cc.situacao', ativo: 'cc.ativo', empresa_id: 'cc.empresa_id',
    data_alteracao: 'cc.data_alteracao', data_cadastro: 'cc.data_cadastro', data_vinculo: 'cc.data_vinculo',
    pedido: 'cc.pedido_atual_id', usuario: "IFNULL(NULLIF(TRIM(u.APELIDO), ''), u.NOME)",
};

/*
 * Listagem (tela do SAX Web e lista do aplicativo): texto (palavras no código ou no nome, ou o número interno),
 * empresa_id, situacao, ativo (S, N ou vazio = todos), data_inicial/data_final (cadastro), avancado (filtro avançado),
 * somente_total=1, colunas (catálogo de caixa_carrinho_filtros), ordem e página (limit=-1 traz todos). Só as empresas
 * liberadas ao usuário (Liberação de filial). Sem ordem pedida, os mais recentes primeiro (como o aplicativo espera).
 */
module.exports.listar = async function (params = {}, { req = null, permitido = () => true } = {}) {
    const p = bancoEmpresa.prefixo() || 'homologacao';
    const where = [`1 = 1${await filiais.condicao(req, 'cc.empresa_id')}`];
    const repl = {};

    const empresa = parseInt(helper.verificarDecodificarPk(params.empresa_id ?? params.empresa ?? ''), 10);
    if (empresa > 0) { repl.empresa = empresa; where.push('cc.empresa_id = :empresa'); }
    const ativo = String(params.ativo ?? '').trim().toUpperCase();
    if (ativo === 'S' || ativo === 'N') { repl.ativo = ativo; where.push('cc.ativo = :ativo'); }
    if (params.situacao && String(params.situacao).trim() !== '') {
        repl.situacao = normalizarSituacao(params.situacao);
        where.push('cc.situacao = :situacao');
    }
    if (params.data_inicial && params.data_final) {
        repl.di = `${params.data_inicial} 00:00:00`;
        repl.df = `${params.data_final} 23:59:59`;
        where.push('cc.data_cadastro BETWEEN :di AND :df');
    }
    const palavras = String(params.texto ?? '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean).slice(0, 10);
    palavras.forEach((t, i) => {
        repl[`t${i}`] = `%${t.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
        const numero = palavras.length === 1 && /^\d{1,9}$/.test(t);
        if (numero) repl.tid = Number(t);
        where.push(`(cc.codigo LIKE :t${i} OR cc.nome LIKE :t${i}${numero ? ' OR cc.id = :tid' : ''})`);
    });
    if (params.avancado) {
        try {
            const compilado = compilar(params.avancado, catalogoFiltros.campos(), { permitido });
            if (compilado.sql) { where.push(compilado.sql); Object.assign(repl, compilado.repl); }
        } catch (erro) {
            if (erro instanceof ErroFiltro) throw erroComStatus(erro.message, 422);
            throw erro;
        }
    }

    const from = `
        FROM ${p}_principal.caixa_carrinho cc
        LEFT JOIN ${p}_principal.empresas e ON e.FILIAL = cc.empresa_id
        LEFT JOIN ${p}_publico.cad_vend u ON u.CODIGO = cc.usuario_atual_id AND cc.usuario_atual_id > 0`;
    const condicao = where.join(' AND ');
    const [{ total }] = await database.query(`SELECT COUNT(*) total ${from} WHERE ${condicao}`, { replacements: repl, type: QueryTypes.SELECT });
    if (String(params.somente_total) === '1') return { total: Number(total) };

    const catalogo = catalogoFiltros.colunas();
    const escolhidas = params.colunas ? colunasGrid.colunasValidas(catalogo, params.colunas) : [];
    let ordem = 'cc.id DESC';
    try {
        const ordens = typeof params.ordem === 'string' ? JSON.parse(params.ordem || '[]') : params.ordem;
        const pedida = Array.isArray(ordens) ? ordens[0] : null;
        const direcao = pedida && String(pedida.ordem || 'ASC').toUpperCase() === 'DESC' ? 'DESC' : 'ASC';
        const extra = pedida && colunasGrid.ordemDa(catalogo, escolhidas, pedida.campo);
        if (pedida && ORDENACOES_SQL[pedida.campo]) ordem = `${ORDENACOES_SQL[pedida.campo]} ${direcao}, cc.id ASC`;
        else if (extra) ordem = `${extra} ${direcao}, cc.id ASC`;
    } catch (e) { /* ordem inválida: usa a padrão */ }

    const limite = params.limit !== undefined ? parseInt(params.limit, 10) : 100;
    const paginacao = limite === -1 ? '' : ` LIMIT ${limite > 0 ? Math.min(limite, 1000) : 100} OFFSET ${Math.max(parseInt(params.offset, 10) || 0, 0)}`;
    const linhas = await database.query(`
        SELECT cc.id, cc.empresa_id, TRIM(IFNULL(e.NOME_REDUZ, '')) empresa_reduz, cc.codigo, cc.nome, cc.situacao,
               cc.usuario_atual_id, cc.pedido_atual_id, cc.data_vinculo, cc.ativo, cc.data_cadastro, cc.data_alteracao,
               u.CODIGO u_codigo, u.NOME u_nome, u.APELIDO u_apelido${colunasGrid.selectExtra(catalogo, escolhidas)}
        ${from} WHERE ${condicao} ORDER BY ${ordem}${paginacao}`, { replacements: repl, type: QueryTypes.SELECT });

    // Mesmo formato de antes (o aplicativo lê usuario_atual { codigo, nome, apelido }), mais o nome da empresa
    const data = linhas.map(({ empresa_reduz, u_codigo, u_nome, u_apelido, ...c }) => ({
        ...c,
        empresa_nome: empresa_reduz ? `${c.empresa_id} - ${empresa_reduz}` : `Empresa ${c.empresa_id}`,
        usuario_atual: u_codigo ? { codigo: u_codigo, nome: u_nome, apelido: u_apelido } : null,
    }));
    return { total: Number(total), colunas: escolhidas, data };
};

module.exports.obterPorId = async function (id) {
    try {
        const idCaixa = parseInt(helper.verificarDecodificarPk(id), 10);
        const caixa = await CaixaCarrinho.findOne({ where: { id: idCaixa } });
        if (!caixa) {
            throw erroComStatus("Caixa/carrinho não encontrado.", 404);
        }

        return await enriquecerDadosCaixa(caixa);
    } catch (erro) {
        console.error("Erro ao obter caixa por ID:", erro);
        throw erro;
    }
};

module.exports.buscarPorCodigo = async function (codigo, empresaId) {
    try {
        const cod = String(codigo || '').trim();
        if (!cod) {
            throw new Error("Código ou QR Code não informado.");
        }

        const where = {
            codigo: cod,
            ativo: 'S'
        };
        if (empresaId) {
            where.empresa_id = parseInt(helper.verificarDecodificarPk(empresaId), 10);
        }

        const caixa = await CaixaCarrinho.findOne({ where });
        if (!caixa) {
            throw new Error(`Caixa/carrinho com código '${cod}' não foi encontrado ou está inativo.`);
        }

        return await enriquecerDadosCaixa(caixa);
    } catch (erro) {
        console.error("Erro ao buscar caixa por código:", erro);
        throw erro;
    }
};

module.exports.criar = async function (dados) {
    try {
        const empresaId = parseInt(helper.verificarDecodificarPk(dados.empresa_id), 10);
        const codigo = String(dados.codigo || '').trim();
        const nome = String(dados.nome || '').trim();

        if (!empresaId || isNaN(empresaId)) {
            throw erroComStatus("Identificador da empresa obrigatório.", 422);
        }
        if (!codigo) {
            throw erroComStatus("Código/QR Code do caixa obrigatório.", 422);
        }
        if (codigo.length > 100 || nome.length > 150) {
            throw erroComStatus("O código deve ter até 100 caracteres e o nome até 150.", 422);
        }
        if (!nome) {
            throw erroComStatus("Nomenclatura/Nome do caixa obrigatório.", 422);
        }
        const situacao = normalizarSituacao(dados.situacao) || 'L';
        if (!SITUACOES_CADASTRO.includes(situacao)) {
            throw erroComStatus("Um caixa/carrinho novo deve ficar Livre ou em Manutenção.", 422);
        }

        const jaExiste = await CaixaCarrinho.findOne({
            where: { empresa_id: empresaId, codigo: codigo }
        });
        if (jaExiste) {
            throw erroComStatus(`Já existe um caixa/carrinho cadastrado com o código '${codigo}'.`, 422);
        }

        const novo = await CaixaCarrinho.create({
            empresa_id: empresaId,
            codigo: codigo,
            nome: nome,
            situacao: situacao,
            ativo: dados.ativo === 'N' ? 'N' : 'S',
            data_cadastro: new Date(),
            data_alteracao: new Date()
        });

        return {
            success: true,
            message: "Caixa/carrinho cadastrado com sucesso.",
            data: novo.dataValues
        };
    } catch (erro) {
        console.error("Erro ao criar caixa/carrinho:", erro);
        throw erro;
    }
};

module.exports.atualizar = async function (id, dados) {
    try {
        const idCaixa = parseInt(helper.verificarDecodificarPk(id), 10);
        const caixa = await CaixaCarrinho.findOne({ where: { id: idCaixa } });
        if (!caixa) {
            throw erroComStatus("Caixa/carrinho não encontrado.", 404);
        }

        if (dados.codigo && String(dados.codigo).trim().length > 100) {
            throw erroComStatus("O código deve ter até 100 caracteres.", 422);
        }
        if (dados.codigo && String(dados.codigo).trim() !== '') {
            const novoCodigo = String(dados.codigo).trim();
            const existeOutro = await CaixaCarrinho.findOne({
                where: {
                    empresa_id: caixa.empresa_id,
                    codigo: novoCodigo,
                    id: { [Op.ne]: idCaixa }
                }
            });
            if (existeOutro) {
                throw erroComStatus(`Já existe outro caixa/carrinho cadastrado com o código '${novoCodigo}'.`, 422);
            }
            caixa.codigo = novoCodigo;
        }

        if (dados.nome && String(dados.nome).trim().length > 150) {
            throw erroComStatus("O nome deve ter até 150 caracteres.", 422);
        }
        if (dados.nome && String(dados.nome).trim() !== '') {
            caixa.nome = String(dados.nome).trim();
        }
        if (dados.situacao) {
            const situacao = normalizarSituacao(dados.situacao);
            // Reenviar a situação atual é aceito (o aplicativo manda sempre); trocar, só entre Livre e Manutenção
            if (situacao !== normalizarSituacao(caixa.situacao)) {
                if (!SITUACOES_CADASTRO.includes(normalizarSituacao(caixa.situacao))) {
                    throw erroComStatus("O caixa/carrinho está em uso ou aguardando conferência; libere-o pela separação antes de mudar a situação.", 422);
                }
                if (!SITUACOES_CADASTRO.includes(situacao)) {
                    throw erroComStatus("No cadastro, a situação só pode ser Livre ou Manutenção; Em uso e Aguardando conferência são definidas pela separação.", 422);
                }
            }
            caixa.situacao = situacao;
        }
        if (dados.ativo) {
            caixa.ativo = dados.ativo === 'N' ? 'N' : 'S';
        }
        caixa.data_alteracao = new Date();

        await caixa.save();

        return {
            success: true,
            message: "Caixa/carrinho atualizado com sucesso.",
            data: caixa.dataValues
        };
    } catch (erro) {
        console.error("Erro ao atualizar caixa/carrinho:", erro);
        throw erro;
    }
};

module.exports.remover = async function (id) {
    try {
        const idCaixa = parseInt(helper.verificarDecodificarPk(id), 10);
        const caixa = await CaixaCarrinho.findOne({ where: { id: idCaixa } });
        if (!caixa) {
            throw erroComStatus("Caixa/carrinho não encontrado.", 404);
        }

        // Se estiver em uso, não permite remover
        if (caixa.situacao === 'U' || caixa.situacao === 'EM_USO' || caixa.situacao === 'AC') {
            throw erroComStatus("Não é possível inativar um caixa/carrinho que está em uso ou aguardando conferência.", 409);
        }

        // Inativa logicamente para preservar histórico
        caixa.ativo = 'N';
        caixa.data_alteracao = new Date();
        await caixa.save();

        return {
            success: true,
            message: "Caixa/carrinho inativado com sucesso."
        };
    } catch (erro) {
        console.error("Erro ao remover caixa/carrinho:", erro);
        throw erro;
    }
};

module.exports.obterEmUsoUsuario = async function (usuarioId, empresaId) {
    try {
        const idUsuario = parseInt(usuarioId, 10);
        if (!idUsuario || idUsuario <= 0) {
            return null;
        }

        const where = {
            usuario_atual_id: idUsuario,
            situacao: { [Op.in]: ['U', 'EM_USO'] },
            ativo: 'S'
        };
        if (empresaId) {
            where.empresa_id = parseInt(helper.verificarDecodificarPk(empresaId), 10);
        }

        const caixa = await CaixaCarrinho.findOne({
            where,
            order: [['data_vinculo', 'DESC'], ['id', 'DESC']]
        });

        if (!caixa) {
            return null;
        }

        const dados = caixa.toJSON();
        if (dados.pedido_atual_id) {
            try {
                const ped = await Pedido.findOne({
                    where: { codigo: dados.pedido_atual_id },
                    attributes: ['codigo', 'id_interna', 'cliente']
                });
                if (ped) {
                    dados.pedido = ped.dataValues;
                }
            } catch (_) {}
        }

        return dados;
    } catch (erro) {
        console.error("Erro ao obter caixa em uso do usuário:", erro);
        throw erro;
    }
};

// Carrinho do vínculo: o caixa_id (o carrinho que a leitura já mostrou na tela) manda; sem ele, o código exato, como a
// busca da leitura. O id só entra quando nenhum carrinho tem aquele código (quem manda o id no campo codigo). Antes era
// "id = 42 OU código = '000042'" e vinha outro carrinho cujo id era o número lido (chamado 52471: leu o 000042, id 51,
// e caiu no id 42, que se chamava 000033 e aguardava conferência)
async function localizarParaVincular(dados, idEmpresa) {
    const daEmpresa = (where) => (idEmpresa ? { ...where, empresa_id: idEmpresa } : where);
    const caixaId = dados.caixa_id ? parseInt(helper.verificarDecodificarPk(dados.caixa_id), 10) : 0;
    if (caixaId > 0) {
        return CaixaCarrinho.findOne({ where: daEmpresa({ id: caixaId }) });
    }
    const codigo = String(dados.codigo ?? '').trim();
    if (!codigo) return null;
    const porCodigo = await CaixaCarrinho.findOne({ where: daEmpresa({ codigo }) });
    if (porCodigo || !/^\d+$/.test(codigo)) return porCodigo;
    return CaixaCarrinho.findOne({ where: daEmpresa({ id: parseInt(codigo, 10) }) });
}

module.exports.vincular = async function (dados, usuarioId) {
    try {
        const codigoOuId = dados.codigo || dados.caixa_id;
        const idUsuario = parseInt(usuarioId || dados.usuario_id || 0, 10);
        let idPedido = dados.pedido_id ? parseInt(helper.verificarDecodificarPk(dados.pedido_id), 10) : null;
        // Pedido em separação por outra pessoa: o carrinho fica com o usuário, mas sem o pedido; a trava (recusar ou
        // assumir com a 580.06) é decidida ao iniciar a separação (movimento_pro_orca/iniciar-app)
        if (idPedido && await require('./movimento_pro_orca').separacaoDeOutro(undefined, idPedido, idUsuario)) idPedido = null;
        const idEmpresa = dados.empresa_id ? parseInt(helper.verificarDecodificarPk(dados.empresa_id), 10) : null;

        if (!codigoOuId) {
            throw new Error("Código ou ID do caixa/carrinho não informado.");
        }
        if (!idUsuario || idUsuario <= 0) {
            throw new Error("Usuário não identificado.");
        }

        const caixa = await localizarParaVincular(dados, idEmpresa);
        if (!caixa) {
            throw new Error(`Caixa/carrinho '${codigoOuId}' não foi encontrado.`);
        }

        if (caixa.ativo !== 'S') {
            throw new Error(`O caixa/carrinho '${caixa.nome}' está inativo.`);
        }

        const sitCaixa = normalizarSituacao(caixa.situacao);
        // Carrinho separado no celular espera a conferência (SAX Separação): fica bloqueado até a conferência terminar ou
        // ser liberado lá (tecla de atalho); o separador já está livre para outra separação com outro carrinho
        if (sitCaixa === 'AC') {
            throw new Error(`O caixa/carrinho '${caixa.nome}' (${caixa.codigo}) está aguardando a conferência${caixa.pedido_atual_id ? ` do pedido ${caixa.pedido_atual_id}` : ''}. Ele só fica livre depois da conferência no MaestriaTech Separação (ou da liberação feita lá). Use outro carrinho.`);
        }
        if (sitCaixa === 'M') {
            throw new Error(`O caixa/carrinho '${caixa.nome}' (${caixa.codigo}) está em manutenção.`);
        }

        // 1. Se o caixa já estiver em uso por OUTRO usuário
        if (sitCaixa === 'U' && caixa.usuario_atual_id && caixa.usuario_atual_id !== idUsuario) {
            let nomeUsuario = `ID #${caixa.usuario_atual_id}`;
            try {
                const u = await Colaborador.findOne({ where: { codigo: caixa.usuario_atual_id }, attributes: ['nome', 'apelido'] });
                if (u && (u.nome || u.apelido)) nomeUsuario = u.nome || u.apelido;
            } catch (_) {}
            throw new Error(`O caixa/carrinho '${caixa.nome}' (${caixa.codigo}) já está em uso pelo operador ${nomeUsuario}.`);
        }

        // 2. Se o caixa JÁ é o caixa atualmente vinculado a este mesmo usuário
        if (sitCaixa === 'U' && caixa.usuario_atual_id === idUsuario) {
            if (idPedido && caixa.pedido_atual_id !== idPedido) {
                caixa.pedido_atual_id = idPedido;
                caixa.data_alteracao = new Date();
                await caixa.save();
            }
            return {
                success: true,
                ja_vinculado: true,
                message: `O caixa/carrinho '${caixa.nome}' (${caixa.codigo}) já está vinculado a você.`,
                data: caixa.dataValues
            };
        }

        // 3. Validação: O usuário logado já possui OUTRO carrinho vinculado em uso?
        const outroCaixaEmUso = await CaixaCarrinho.findOne({
            where: {
                usuario_atual_id: idUsuario,
                situacao: { [Op.in]: ['U', 'EM_USO'] },
                ativo: 'S',
                id: { [Op.ne]: caixa.id }
            }
        });

        if (outroCaixaEmUso) {
            throw new Error(`Você já possui o caixa/carrinho '${outroCaixaEmUso.nome}' (${outroCaixaEmUso.codigo}) vinculado. Desvincule-o antes de vincular outro carrinho.`);
        }

        // 4. Efetiva o vínculo de um novo caixa
        const dataAgora = new Date();
        caixa.situacao = 'U';
        caixa.usuario_atual_id = idUsuario;
        if (idPedido) {
            caixa.pedido_atual_id = idPedido;
        }
        caixa.data_vinculo = dataAgora;
        caixa.data_alteracao = dataAgora;
        await caixa.save();

        // 5. Registra no histórico
        try {
            await CaixaCarrinhoHistorico.create({
                caixa_id: caixa.id,
                empresa_id: caixa.empresa_id,
                usuario_id: idUsuario,
                pedido_id: idPedido,
                data_inicio: dataAgora,
                data_fim: null,
                status: 'VINCULADO',
                observacao: `Caixa vinculado no aplicativo pelo operador ID ${idUsuario}${idPedido ? ` para o pedido #${idPedido}` : ''}`,
                data_cadastro: dataAgora
            });
        } catch (eHist) {
            console.warn("Aviso ao registrar histórico de vínculo:", eHist.message);
        }

        return {
            success: true,
            message: `Caixa/carrinho '${caixa.nome}' vinculado com sucesso ao usuário.`,
            data: caixa.dataValues
        };
    } catch (erro) {
        console.error("Erro ao vincular caixa/carrinho:", erro);
        throw erro;
    }
};

module.exports.desvincular = async function (caixaId, usuarioId) {
    try {
        let caixa = null;
        if (caixaId) {
            const idCaixa = parseInt(helper.verificarDecodificarPk(caixaId), 10);
            caixa = await CaixaCarrinho.findOne({ where: { id: idCaixa } });
        } else if (usuarioId) {
            const idUsuario = parseInt(usuarioId, 10);
            caixa = await CaixaCarrinho.findOne({
                where: { usuario_atual_id: idUsuario, situacao: { [Op.in]: ['U', 'EM_USO'] }, ativo: 'S' }
            });
        }

        if (!caixa) {
            return {
                success: true,
                message: "Nenhum caixa/carrinho encontrado para desvincular."
            };
        }

        const dataAgora = new Date();
        const idCaixaLiberado = caixa.id;

        caixa.situacao = 'L';
        caixa.usuario_atual_id = null;
        caixa.pedido_atual_id = null;
        caixa.data_vinculo = null;
        caixa.data_alteracao = dataAgora;
        await caixa.save();

        // Atualiza histórico se houver registro aberto
        try {
            const ultHist = await CaixaCarrinhoHistorico.findOne({
                where: {
                    caixa_id: idCaixaLiberado,
                    status: { [Op.in]: ['INICIADO', 'VINCULADO'] }
                },
                order: [['id', 'DESC']]
            });
            if (ultHist) {
                ultHist.data_fim = dataAgora;
                ultHist.status = 'FINALIZADO';
                ultHist.observacao = (ultHist.observacao ? ultHist.observacao + '. ' : '') + 'Desvinculado manualmente pelo operador.';
                await ultHist.save();
            }
        } catch (eHist) {
            console.warn("Aviso ao atualizar histórico de desvinculo:", eHist.message);
        }

        return {
            success: true,
            message: `Caixa/carrinho '${caixa.nome}' desvinculado e liberado com sucesso.`
        };
    } catch (erro) {
        console.error("Erro ao desvincular caixa/carrinho:", erro);
        throw erro;
    }
};

module.exports.obterHistorico = async function (caixaId) {
    try {
        const idCaixa = parseInt(helper.verificarDecodificarPk(caixaId), 10);
        const prefix = bancoEmpresa.prefixo() || 'homologacao';
        const dbPublico = `${prefix}_publico`;

        const sql = `
            SELECT 
                h.id AS id,
                h.caixa_id AS caixa_id,
                h.empresa_id AS empresa_id,
                h.usuario_id AS usuario_id,
                h.pedido_id AS pedido_id,
                h.data_inicio AS data_inicio,
                h.data_fim AS data_fim,
                h.status AS status,
                h.observacao AS observacao,
                h.data_cadastro AS data_cadastro,
                u.NOME AS usuario_nome,
                u.APELIDO AS usuario_apelido,
                p.ID_INTERNA AS pedido_id_interna,
                p.DATA_CADASTRO AS pedido_data,
                c.NOME AS cliente_nome
            FROM caixa_carrinho_historico h
            LEFT JOIN ${dbPublico}.cad_vend u ON u.CODIGO = h.usuario_id
            LEFT JOIN cad_orca p ON p.CODIGO = h.pedido_id
            LEFT JOIN ${dbPublico}.cad_clie c ON c.CODIGO = p.CLIENTE
            WHERE h.caixa_id = ?
            ORDER BY h.id DESC
        `;

        const [historico] = await database.query(sql, { replacements: [idCaixa] });

        return (historico || []).map(h => ({
            ...h,
            usuario_nome: h.usuario_nome || h.usuario_apelido || `Usuário #${h.usuario_id}`,
            pedido_id_encoded: helper.verificarCodificarPk(h.pedido_id)
        }));
    } catch (erro) {
        console.error("Erro ao consultar histórico do caixa/carrinho:", erro);
        throw erro;
    }
};

/**
 * Liberação manual do carrinho (rotina única do SAX Web — Caixas / carrinhos, do SAX Separação — tecla de atalho na
 * conferência — e do aplicativo ao desvincular o carrinho de outra pessoa ou aguardando conferência).
 * Libera o carrinho em uso no celular (U) ou aguardando conferência (AC); com somenteAguardando, só o AC.
 * Recusa se o pedido do carrinho está aberto para conferência numa estação (409: cancele a conferência antes).
 * Grava o histórico do carrinho, uma linha no histórico de observações do pedido e o log do desktop.
 *   liberarManual({ caixaId | codigo + empresaId, usuarioId, motivo, origem: 'SAX Web'|'SAX Separação'|'aplicativo',
 *                   computador, somenteAguardando, empresasLiberadas: null | [filiais] })
 *   → { caixa: { id, codigo, nome, empresa_id }, situacao_anterior, pedido, usuario_anterior }
 */
module.exports.liberarManual = async function ({ caixaId = null, codigo = null, empresaId = null, usuarioId, motivo, origem = 'MaestriaTech', computador = null, somenteAguardando = false, empresasLiberadas = null }) {
    const texto = String(motivo || '').trim().slice(0, 200);
    if (texto.length < 3) throw erroComStatus('Informe o motivo da liberação (ex.: "pedido cancelado", "carrinho esvaziado sem conferir").', 422);
    const P = bancoEmpresa.prefixo();
    const t = await database.transaction();
    try {
        const [cx] = await database.query(`SELECT id, codigo, nome, empresa_id, situacao, usuario_atual_id, pedido_atual_id FROM ${P}_principal.caixa_carrinho
            WHERE ${caixaId ? 'id = :id' : 'codigo = :codigo AND empresa_id = :empresa'} AND ativo = 'S' LIMIT 1 FOR UPDATE`,
        { replacements: { id: Number(caixaId) || 0, codigo: String(codigo || '').trim(), empresa: Number(empresaId) || 0 }, type: database.QueryTypes.SELECT, transaction: t });
        if (!cx || (Array.isArray(empresasLiberadas) && !empresasLiberadas.includes(Number(cx.empresa_id)))) throw erroComStatus('Caixa/carrinho não encontrado.', 404);
        const sit = normalizarSituacao(cx.situacao);
        const aceitas = somenteAguardando ? ['AC'] : ['AC', 'U'];
        if (!aceitas.includes(sit)) {
            throw erroComStatus(`O caixa/carrinho '${cx.nome}' (${cx.codigo}) ${sit === 'L' ? 'já está livre' : sit === 'M' ? 'está em manutenção' : 'não está em uso'}${somenteAguardando && sit === 'U' ? ' — está em separação no celular, não aguardando conferência' : ''}: não há o que liberar.`, 422);
        }
        const pedido = Number(cx.pedido_atual_id) || 0;
        if (pedido) {
            const tr = await require('./conferencia/trava').doPedido(pedido, t);
            if (tr) throw erroComStatus(`O pedido ${pedido} do caixa/carrinho ${cx.codigo} está aberto para conferência por ${tr.apelido}${tr.estacao ? ` na estação ${tr.estacao}` : ''}: cancele a conferência antes de liberar.`, 409);
        }
        const [quem] = await database.query(`SELECT COALESCE(NULLIF(TRIM(APELIDO), ''), NOME) AS nome FROM ${P}_publico.cad_vend WHERE CODIGO = :id`,
            { replacements: { id: Number(usuarioId) || 0 }, type: database.QueryTypes.SELECT, transaction: t });
        const apelido = String((quem && quem.nome) || `Usuário ${usuarioId}`).trim();
        let anterior = '';
        if (cx.usuario_atual_id) {
            const [u] = await database.query(`SELECT COALESCE(NULLIF(TRIM(APELIDO), ''), NOME) AS nome FROM ${P}_publico.cad_vend WHERE CODIGO = :id`,
                { replacements: { id: cx.usuario_atual_id }, type: database.QueryTypes.SELECT, transaction: t });
            anterior = String((u && u.nome) || '').trim();
        }
        const estado = sit === 'AC' ? 'aguardando conferência' : `em uso${anterior ? ` por ${anterior}` : ''} no celular`;
        await database.query(`UPDATE ${P}_principal.caixa_carrinho SET situacao = 'L', usuario_atual_id = NULL, pedido_atual_id = NULL, data_vinculo = NULL, data_alteracao = NOW() WHERE id = :id`,
            { replacements: { id: cx.id }, transaction: t });
        // Fecha o histórico aberto e registra a liberação
        await database.query(`UPDATE ${P}_principal.caixa_carrinho_historico SET data_fim = NOW() WHERE caixa_id = :id AND data_fim IS NULL`, { replacements: { id: cx.id }, transaction: t });
        await database.query(`INSERT INTO ${P}_principal.caixa_carrinho_historico (caixa_id, empresa_id, usuario_id, pedido_id, data_inicio, data_fim, status, observacao, data_cadastro)
            VALUES (:caixa, :empresa, :usuario, :pedido, NOW(), NOW(), 'LIBERADO', :obs, NOW())`, {
            replacements: { caixa: cx.id, empresa: cx.empresa_id, usuario: Number(usuarioId) || 0, pedido: pedido || null,
                obs: `Liberado manualmente (${origem}) por ${apelido}; estava ${estado}. Motivo: ${texto}`.slice(0, 250) }, transaction: t });
        if (pedido) {
            const mov = require('./movimento_pro_orca');
            const agora = new Date();
            await mov.anotarObservacao(t, pedido, Number(usuarioId) || 0, `Carrinho ${cx.codigo} liberado manualmente (${origem}) por ${apelido} em ${mov.dataHoraBr(agora)}; estava ${estado}. Motivo: ${texto}`, agora);
        }
        const d = new Date(); const z = (n) => String(n).padStart(2, '0');
        await database.query(`INSERT INTO ${P}_xlog.log (APELIDO, COMPUTADOR, DATA, HORA, ACAO, HISTORICO) VALUES (:apelido, :computador, :data, :hora, '5', :historico)`, {
            replacements: { apelido: apelido.slice(0, 20), computador: String(computador || origem.toUpperCase()).slice(0, 30),
                data: `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`, hora: `${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())}`,
                historico: `CARRINHO ${cx.codigo} LIBERADO MANUALMENTE (${origem.toUpperCase()})${pedido ? ` - PEDIDO ${pedido}` : ''}. MOTIVO: ${texto}`.slice(0, 250) }, transaction: t });
        await t.commit();
        return { caixa: { id: cx.id, codigo: cx.codigo, nome: cx.nome, empresa_id: cx.empresa_id }, situacao_anterior: sit, pedido: pedido || null, usuario_anterior: anterior || null };
    } catch (erro) {
        await t.rollback().catch(() => {});
        throw erro;
    }
};
