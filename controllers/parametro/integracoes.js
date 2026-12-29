const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const EmpresaService = require('../../services/parametro/empresa');
const catalogo = require('../../utils/integracoes_catalogo');

/*
 * Loja de integrações (Parâmetros e Configurações > Parâmetros > Loja de integrações) e menu "Integrações".
 *
 *   GET    /integracoes/catalogo?empresa=:id         blocos e situação de cada integração na empresa (1013.01)
 *   POST   /integracoes/:chave/empresa/:id           ativa na Loja (só registra; 1013.02)
 *   DELETE /integracoes/:chave/empresa/:id           desativa na Loja (1013.02); 409 se ligada na configuração
 *   GET    /integracoes/ativas                       integrações refeitas e ativadas nas empresas liberadas (menu)
 *
 * "Ativada" = registrada em integracao_empresa (ATIVO = 'S') ou ligada no desktop (flag de cada integração, ver
 * utils/integracoes_catalogo.js). Ligar a integração de verdade é feito na tela de configuração de cada uma.
 * Empresas: só as liberadas ao usuário (Colaboradores > Liberação de filial; supervisor vê todas).
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });

const PERMISSAO = { consultar: '1013.01', ativar: '1013.02' };
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Supervisor &gt; 1013 - Loja de integrações';
const semPermissao = (res, acao, funcao) => res.status(403).json({
    message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${funcao}</small>`,
});
const NAO_LIBERADA = 'Empresa não encontrada ou não liberada para você (Cadastros > Colaboradores > Liberação de filial).';
const SEM_TABELA = 'A Loja de integrações ainda não foi preparada no banco desta empresa. Peça ao suporte da MaestriaTech para aplicar a atualização do banco (script da Loja de integrações).';

const LOG = {
    tabela: 'integracao_empresa', entidade: 'Integração da empresa',
    rotulos: { integracao: 'Integração', ativo: 'Ativada na Loja' },
};

/** Empresas liberadas ao usuário (código e nome), na ordem do código. */
async function empresasLiberadas(req) {
    const permitidas = await EmpresaService.codigosPermitidos(req);
    if (permitidas !== null && !permitidas.length) return [];
    const filtro = permitidas === null ? '' : ` AND FILIAL IN (${permitidas.map(Number).join(',')})`;
    const linhas = await consultar(`SELECT FILIAL codigo, TRIM(COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL)) nome,
            IF(SITUACAO = 'A' AND COALESCE(ATIVO, 'S') <> 'N', 'A', 'I') situacao
        FROM ${P()}_principal.empresas WHERE 1 = 1${filtro} ORDER BY FILIAL`);
    return linhas.map((l) => ({ codigo: Number(l.codigo), nome: l.nome || `Empresa ${l.codigo}`, situacao: l.situacao }));
}

const codigoDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;

function itemParaTela(i, ligadas, registradas) {
    const ligada = ligadas.has(i.chave);
    const registrada = registradas.has(i.chave);
    return {
        chave: i.chave, nome: i.nome, bloco: i.bloco, descricao: i.descricao, logo: i.logo, cor: i.cor, nivel: i.nivel, web: i.web,
        ativada: i.web !== 'informativa' && (ligada || registrada), ligada, registrada,
        tela: i.tela || null, caminho_desktop: i.caminhoDesktop || null, aviso: i.aviso || null, local: i.local || null, icone: i.icone || null,
    };
}

/** GET /integracoes/catalogo?empresa=:id */
module.exports.catalogo = async function (req, res) {
    try {
        if (!(await helper.verificarPermissao(PERMISSAO.consultar, req.userId))) return semPermissao(res, 'consultar a loja de integrações', 'Consultar (1013.01)');
        const empresas = await empresasLiberadas(req);
        if (!empresas.length) return res.status(404).json({ message: 'Nenhuma empresa liberada para você (Cadastros > Colaboradores > Liberação de filial).' });
        const pedida = req.query.empresa !== undefined && req.query.empresa !== '' ? codigoDe(req.query.empresa) : null;
        const empresa = pedida === null ? empresas[0] : empresas.find((e) => e.codigo === pedida);
        if (!empresa) return res.status(404).json({ message: NAO_LIBERADA });

        const [ligadas, registradas, preparada, podeAtivar] = await Promise.all([
            catalogo.ligadas([empresa.codigo]),
            catalogo.registradas([empresa.codigo]),
            catalogo.temRegistro(),
            helper.verificarPermissao(PERMISSAO.ativar, req.userId),
        ]);
        const l = ligadas.get(empresa.codigo) || new Set();
        const r = registradas.get(empresa.codigo) || new Set();
        const itens = catalogo.INTEGRACOES.map((i) => itemParaTela(i, l, r));
        const blocos = catalogo.BLOCOS.map((b) => {
            const lista = itens.filter((i) => i.bloco === b.chave);
            return { ...b, total: lista.length, ativadas: lista.filter((i) => i.ativada).length, itens: lista };
        });
        res.json({
            empresa, empresas, preparada, pode_ativar: podeAtivar,
            totais: { integracoes: itens.length, ativadas: itens.filter((i) => i.ativada).length, refeitas: itens.filter((i) => i.web === 'refeita').length },
            blocos,
        });
    } catch (erro) {
        console.error('Loja de integrações (catálogo):', erro);
        res.status(500).json({ message: 'Erro ao consultar a loja de integrações.' });
    }
};

/** Confere permissão, chave e empresa; devolve { integracao, empresa } ou responde o erro. */
async function conferir(req, res, acao) {
    if (!(await helper.verificarPermissao(PERMISSAO.ativar, req.userId))) {
        semPermissao(res, `${acao} integrações na loja`, 'Ativar/desativar (1013.02)');
        return null;
    }
    const integracao = catalogo.obter(req.params.chave);
    if (!integracao) {
        res.status(422).json({ message: `Integração "${String(req.params.chave).slice(0, 40)}" não existe no catálogo.`, campos: ['integracao'] });
        return null;
    }
    // Desativar vale também para uma integração ainda não refeita (ex.: registrada pela carga inicial e já desligada no desktop)
    if (integracao.web === 'informativa' || (['a_refatorar', 'descontinuada', 'em_desenvolvimento'].includes(integracao.web) && acao === 'ativar')) {
        const onde = integracao.web === 'informativa'
            ? `Ela não é ativada por empresa: fica configurada em ${integracao.local}.`
            : integracao.aviso || `Esta integração ainda é configurada no MaestriaTech desktop (${integracao.caminhoDesktop}) e será refeita no MaestriaTech em breve.`;
        res.status(422).json({ message: `${integracao.nome}: ${onde}`, campos: ['integracao'] });
        return null;
    }
    const codigo = codigoDe(req.params.id);
    if (!codigo || !(await EmpresaService.liberada(req, codigo))) {
        res.status(404).json({ message: NAO_LIBERADA });
        return null;
    }
    const [empresa] = await consultar(`SELECT FILIAL codigo, TRIM(COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL)) nome FROM ${P()}_principal.empresas WHERE FILIAL = :codigo`, { codigo });
    if (!empresa) {
        res.status(404).json({ message: NAO_LIBERADA });
        return null;
    }
    if (!(await catalogo.temRegistro())) {
        catalogo.renovarEstrutura();
        if (!(await catalogo.temRegistro())) {
            res.status(503).json({ message: SEM_TABELA });
            return null;
        }
    }
    return { integracao, empresa: { codigo: Number(empresa.codigo), nome: empresa.nome } };
}

const linhaRegistro = async (empresa, chave) => (await consultar(
    `SELECT ID, ATIVO FROM ${P()}_principal.integracao_empresa WHERE EMPRESA_ID = :empresa AND INTEGRACAO = :chave`, { empresa, chave }))[0] || null;

/**
 * Registra a ativação (usada também pela tela da integração ao ligá-la). Não confere permissão.
 * Devolve true quando mudou algo. Sem a tabela, não faz nada.
 */
async function registrarAtivacao(req, empresaId, chave) {
    if (!(await catalogo.temRegistro())) return false;
    const atual = await linhaRegistro(empresaId, chave);
    if (atual && atual.ATIVO === 'S') return false;
    const usuario = Number(req.userId) || null;
    if (atual) {
        await principal.query(`UPDATE ${P()}_principal.integracao_empresa SET ATIVO = 'S', DATA_ATIVACAO = NOW(), USUARIO_ATIVACAO_ID = :usuario,
            DATA_DESATIVACAO = NULL, USUARIO_DESATIVACAO_ID = NULL WHERE ID = :id`, { type: QueryTypes.UPDATE, replacements: { usuario, id: atual.ID } });
    } else {
        await principal.query(`INSERT INTO ${P()}_principal.integracao_empresa (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO, USUARIO_ATIVACAO_ID)
            VALUES (:empresa, :chave, 'S', NOW(), :usuario)`, { type: QueryTypes.INSERT, replacements: { empresa: empresaId, chave, usuario } });
    }
    const integracao = catalogo.obter(chave);
    await auditoria.registrar(req, {
        ...LOG, registroId: Number(empresaId), acao: atual ? 'A' : 'I', descricao: integracao ? integracao.nome : chave,
        antes: atual ? { integracao: integracao ? integracao.nome : chave, ativo: 'Não' } : null,
        depois: { integracao: integracao ? integracao.nome : chave, ativo: 'Sim' },
    });
    return true;
}
module.exports.registrarAtivacao = registrarAtivacao;

/** POST /integracoes/:chave/empresa/:id */
module.exports.ativar = async function (req, res) {
    try {
        const c = await conferir(req, res, 'ativar');
        if (!c) return;
        const mudou = await registrarAtivacao(req, c.empresa.codigo, c.integracao.chave);
        res.status(mudou ? 201 : 200).json({
            message: mudou ? `${c.integracao.nome} ativada para ${c.empresa.nome}. Ela já aparece no menu Integrações; ligue-a na configuração.`
                : `${c.integracao.nome} já estava ativada para ${c.empresa.nome}.`,
            chave: c.integracao.chave, empresa: c.empresa.codigo, tela: c.integracao.tela,
        });
    } catch (erro) {
        console.error('Loja de integrações (ativar):', erro);
        res.status(500).json({ message: 'Erro ao ativar a integração.' });
    }
};

/** DELETE /integracoes/:chave/empresa/:id */
module.exports.desativar = async function (req, res) {
    try {
        const c = await conferir(req, res, 'desativar');
        if (!c) return;
        const ligadas = await catalogo.ligadas([c.empresa.codigo], [c.integracao.chave]);
        if ((ligadas.get(c.empresa.codigo) || new Set()).has(c.integracao.chave)) {
            return res.status(409).json({
                message: `${c.integracao.nome} está ligada para ${c.empresa.nome}. Antes de desativar na loja, desligue a integração na configuração dela (Integrações > ${c.integracao.nome}) e salve.`,
                tela: c.integracao.tela,
            });
        }
        const atual = await linhaRegistro(c.empresa.codigo, c.integracao.chave);
        if (!atual || atual.ATIVO !== 'S') return res.json({ message: `${c.integracao.nome} já estava desativada para ${c.empresa.nome}.` });
        await principal.query(`UPDATE ${P()}_principal.integracao_empresa SET ATIVO = 'N', DATA_DESATIVACAO = NOW(), USUARIO_DESATIVACAO_ID = :usuario WHERE ID = :id`,
            { type: QueryTypes.UPDATE, replacements: { usuario: Number(req.userId) || null, id: atual.ID } });
        await auditoria.registrar(req, {
            ...LOG, registroId: c.empresa.codigo, acao: 'A', descricao: c.integracao.nome,
            antes: { integracao: c.integracao.nome, ativo: 'Sim' }, depois: { integracao: c.integracao.nome, ativo: 'Não' },
        });
        res.json({ message: `${c.integracao.nome} desativada para ${c.empresa.nome}.` });
    } catch (erro) {
        console.error('Loja de integrações (desativar):', erro);
        res.status(500).json({ message: 'Erro ao desativar a integração.' });
    }
};

/**
 * GET /integracoes/ativas — para o menu "Integrações": refeitas no SAX Web e ativadas em alguma empresa liberada.
 * Sem permissão própria (o menu mostra o item com o aviso de acesso negado); só nomes e códigos de empresa.
 * `chaves`: todas as integrações ativas, inclusive as ainda configuradas no SAX desktop (Qive, Precode, Correios...), para o
 * menu mostrar só as telas das integrações que a empresa usa. `empresas_chaves`: em quais empresas liberadas cada uma está ligada.
 */
module.exports.ativas = async function (req, res) {
    try {
        const empresas = await empresasLiberadas(req);
        const codigos = empresas.map((e) => e.codigo);
        const refeitas = catalogo.refeitas();
        const [ligadas, registradas] = codigos.length
            ? await Promise.all([catalogo.ligadas(codigos), catalogo.registradas(codigos)])
            : [new Map(), new Map()];
        const data = refeitas.map((i) => ({
            chave: i.chave, nome: i.nome, tela: i.tela, icone: i.icone || 'fa-plug', permissoes: i.permissoes || [],
            empresas: empresas.filter((e) => (ligadas.get(e.codigo) || new Set()).has(i.chave) || (registradas.get(e.codigo) || new Set()).has(i.chave))
                .map((e) => ({ codigo: e.codigo, nome: e.nome, ligada: (ligadas.get(e.codigo) || new Set()).has(i.chave) })),
        })).filter((i) => i.empresas.length);
        const chaves = catalogo.INTEGRACOES.map((i) => i.chave)
            .filter((c) => codigos.some((e) => (ligadas.get(e) || new Set()).has(c) || (registradas.get(e) || new Set()).has(c)));
        // Empresas com cada integração ligada, para as ações que dependem da empresa do registro (ex.: etiqueta dos Correios da nota)
        const empresasChaves = Object.fromEntries(chaves.map((c) => [c, codigos.filter((e) => (ligadas.get(e) || new Set()).has(c))]));
        res.json({ total: data.length, data, chaves, empresas_chaves: empresasChaves });
    } catch (erro) {
        console.error('Loja de integrações (ativas):', erro);
        res.status(500).json({ message: 'Erro ao consultar as integrações ativas.' });
    }
};

module.exports.empresasLiberadas = empresasLiberadas;
