const bancoEmpresa = require('../../../utils/banco_empresa');
const auditoria = require('../../../utils/auditoria');
const notificacao = require('../../../utils/notificacao');
const b = require('../baixa/banco');
const http = require('./cliente_http');
const c = require('./conversao');
const fila = require('./fila');

/*
 * ProJuris → SAX: sincronizações (rotina a cada 10 minutos com PROJURIS_AGENDADO=S, ou "Sincronizar agora" na tela da
 * integração). Regras do desktop (uIntegracaoProJuris.pas), sem os defeitos levantados em 14/11/2026:
 *
 *   UNIDADES     árvore de unidades organizacionais → centro de custo (1º nível), projeto (2º) e atividade (3º),
 *                pelo PROJURIS_ID; o nome do ProJuris prevalece.
 *   CLIENTES     pessoas alteradas desde a última passada (atualizadoDesde) → cad_clie pelo PROJURIS_ID (o ProJuris
 *                pode sobrescrever o cadastro, como no desktop). Pessoa nova com o mesmo CPF/CNPJ de um cliente sem
 *                vínculo é ligada a ele em vez de criar outro. Em partes (páginas por rodada), com cursor.
 *   TITULOS      receitas emitidas desde a última passada (com 3 dias de folga) → um título a receber por parcela em
 *                aberto ainda sem vínculo (ct_receb_projuris). Parcela com problema vai para a lista de títulos com
 *                erro (projuris_titulo_erro), com o motivo; resolvida sozinha quando importar depois.
 *   CONFERENCIA  títulos em aberto já ligados, em partes: título ou parcela que sumiu do ProJuris, parcela baixada lá e
 *                aberta aqui, valor ou vencimento diferente → lista de diferenças (projuris_diferenca) para o
 *                usuário confirmar. Nada é excluído do SAX.
 *
 * Empresa do título importado: a do tipo de recebimento encontrado pelo par (tipo de pagamento, conta) da parcela
 * (tip_rece.FILIAL, regra atual do desktop); sem empresa no tipo, a empresa da integração que buscou.
 * Contas do ProJuris com o mesmo acesso em mais de uma empresa são buscadas uma vez só (a de menor código).
 */

const PAGINAS_CLIENTES_POR_RODADA = 5;
const TITULOS_CONFERIDOS_POR_RODADA = 150;
const FOLGA_TITULOS_DIAS = 3;
const PRIMEIRA_BUSCA_DIAS = 30;
const TIPOS = ['UNIDADES', 'CLIENTES', 'TITULOS', 'CONFERENCIA'];

const PRI = () => b.PRI();
const FIN = () => b.FIN();
const PUB = () => b.PUB();
const texto = (v) => String(v ?? '').trim();
const reqSistema = (req) => req || { userId: 0, headers: {}, origemAuditoria: 'MaestriaTech PROJURIS' };
const p2 = (n) => String(n).padStart(2, '0');
const dataHora = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;

// ------------------------------------------------------------------------------------------- controle das rotinas

async function controle(empresaId, tipo) {
    const [l] = await b.consultar(`SELECT EMPRESA_ID AS empresa, TIPO AS tipo, DATE_FORMAT(CURSOR_DATA, '%Y-%m-%d %H:%i:%s') AS cursor_data, CURSOR_TEXTO AS cursor_texto,
		DATE_FORMAT(ULTIMA_EXECUCAO, '%Y-%m-%d %H:%i:%s') AS ultima_execucao, DATE_FORMAT(ULTIMO_SUCESSO, '%Y-%m-%d %H:%i:%s') AS ultimo_sucesso,
		SITUACAO AS situacao, MENSAGEM AS mensagem, PROCESSADOS AS processados, ERROS AS erros, DURACAO_MS AS duracao_ms
		FROM ${PRI()}.projuris_sincronizacao WHERE EMPRESA_ID = :empresa AND TIPO = :tipo`, { empresa: Number(empresaId), tipo });
    return l || null;
}

async function gravarControle(empresaId, tipo, dados) {
    const campos = { CURSOR_DATA: dados.cursorData, CURSOR_TEXTO: dados.cursorTexto, ULTIMA_EXECUCAO: dados.ultimaExecucao, ULTIMO_SUCESSO: dados.ultimoSucesso,
        SITUACAO: dados.situacao, MENSAGEM: dados.mensagem, PROCESSADOS: dados.processados, ERROS: dados.erros, DURACAO_MS: dados.duracao };
    const usados = Object.entries(campos).filter(([, v]) => v !== undefined);
    const repl = { empresa: Number(empresaId), tipo };
    usados.forEach(([k, v]) => { repl[k] = v === null ? null : (typeof v === 'string' ? v.slice(0, k === 'MENSAGEM' ? 4000 : 100) : v); });
    await b.executar(`INSERT INTO ${PRI()}.projuris_sincronizacao (EMPRESA_ID, TIPO${usados.map(([k]) => `, ${k}`).join('')})
		VALUES (:empresa, :tipo${usados.map(([k]) => `, :${k}`).join('')})
		ON DUPLICATE KEY UPDATE ${usados.map(([k]) => `${k} = VALUES(${k})`).join(', ') || 'TIPO = TIPO'}`, repl);
}

// ------------------------------------------------------------------------------------------- unidades organizacionais

async function registrar(req, tabela, entidade, registroId, acao, antes, depois, rotulos) {
    await auditoria.registrar(reqSistema(req), { tabela, entidade, registroId, acao, antes, depois, rotulos, descricao: 'sincronização ProJuris' });
}

async function unidades(conf, { req } = {}) {
    const dados = await http.chamar(conf, '/adv-service/unidade-organizacional/todos/arvore');
    const raiz = dados && Array.isArray(dados.nodeWs) && dados.nodeWs[0];
    const centros = raiz && Array.isArray(raiz.nodeWs) ? raiz.nodeWs : [];
    const r = { centros: 0, projetos: 0, atividades: 0, incluidos: 0, alterados: 0 };
    const hoje = b.agora().data;
    for (const cc of centros) {
        const nome = texto(cc.valor).slice(0, 50);
        let [centro] = await b.consultar(`SELECT CODIGO AS codigo, NOME AS nome, ATIVO AS ativo FROM ${PRI()}.centro_custo WHERE PROJURIS_ID = :id ORDER BY CODIGO LIMIT 1`, { id: Number(cc.chave) });
        if (!centro) {
            const codigo = await b.inserir(`INSERT INTO ${PRI()}.centro_custo (NOME, ATIVO, DATA_CADASTRO, PROJURIS_ID) VALUES (:nome, 'S', :hoje, :id)`, { nome, hoje, id: Number(cc.chave) });
            centro = { codigo };
            r.incluidos += 1;
            await registrar(req, 'centro_custo', 'Centro de custo', codigo, 'I', null, { nome, projuris_id: cc.chave }, { nome: 'Nome', projuris_id: 'Código ProJuris' });
        } else if (centro.nome !== nome || centro.ativo !== 'S') {
            await b.executar(`UPDATE ${PRI()}.centro_custo SET NOME = :nome, ATIVO = 'S', DATA_ALTERACAO = :hoje WHERE CODIGO = :codigo`, { nome, hoje, codigo: centro.codigo });
            r.alterados += 1;
            await registrar(req, 'centro_custo', 'Centro de custo', centro.codigo, 'A', { nome: centro.nome, ativo: centro.ativo }, { nome, ativo: 'S' }, { nome: 'Nome', ativo: 'Ativo' });
        }
        r.centros += 1;
        for (const pj of (Array.isArray(cc.nodeWs) ? cc.nodeWs : [])) {
            const desc = texto(pj.valor).slice(0, 100);
            let [projeto] = await b.consultar(`SELECT ID_PROJETO AS id, DESCRICAO AS descricao, ID_CENTROCUSTO AS centro, ATIVO AS ativo FROM ${PUB()}.projeto WHERE PROJURIS_ID = :id ORDER BY ID_PROJETO LIMIT 1`, { id: Number(pj.chave) });
            if (!projeto) {
                const id = await b.inserir(`INSERT INTO ${PUB()}.projeto (DESCRICAO, ATIVO, DATA_CADASTRO, ID_CENTROCUSTO, PROJURIS_ID) VALUES (:desc, 'S', :hoje, :centro, :id)`,
                    { desc, hoje, centro: centro.codigo, id: Number(pj.chave) });
                projeto = { id };
                r.incluidos += 1;
                await registrar(req, 'projeto', 'Projeto', id, 'I', null, { descricao: desc, centro_custo: centro.codigo, projuris_id: pj.chave }, { descricao: 'Descrição', centro_custo: 'Centro de custo', projuris_id: 'Código ProJuris' });
            } else if (projeto.descricao !== desc || Number(projeto.centro) !== Number(centro.codigo) || projeto.ativo !== 'S') {
                await b.executar(`UPDATE ${PUB()}.projeto SET DESCRICAO = :desc, ID_CENTROCUSTO = :centro, ATIVO = 'S' WHERE ID_PROJETO = :id`, { desc, centro: centro.codigo, id: projeto.id });
                r.alterados += 1;
                await registrar(req, 'projeto', 'Projeto', projeto.id, 'A', { descricao: projeto.descricao, centro_custo: projeto.centro, ativo: projeto.ativo },
                    { descricao: desc, centro_custo: centro.codigo, ativo: 'S' }, { descricao: 'Descrição', centro_custo: 'Centro de custo', ativo: 'Ativo' });
            }
            r.projetos += 1;
            for (const at of (Array.isArray(pj.nodeWs) ? pj.nodeWs : [])) {
                const descA = texto(at.valor).slice(0, 100);
                const [ativ] = await b.consultar(`SELECT ID_ATIVIDADE AS id, DESCRICAO AS descricao, LIG_ID_PROJETO AS projeto FROM ${PUB()}.projeto_atividades WHERE PROJURIS_ID = :id ORDER BY ID_ATIVIDADE LIMIT 1`, { id: Number(at.chave) });
                if (!ativ) {
                    const id = await b.inserir(`INSERT INTO ${PUB()}.projeto_atividades (DESCRICAO, LIG_ID_PROJETO, DATA_CADASTRO, PROJURIS_ID) VALUES (:desc, :projeto, :hoje, :id)`,
                        { desc: descA, projeto: projeto.id, hoje, id: Number(at.chave) });
                    r.incluidos += 1;
                    await registrar(req, 'projeto_atividades', 'Atividade do projeto', id, 'I', null, { descricao: descA, projeto: projeto.id, projuris_id: at.chave }, { descricao: 'Descrição', projeto: 'Projeto', projuris_id: 'Código ProJuris' });
                } else if (ativ.descricao !== descA || Number(ativ.projeto) !== Number(projeto.id)) {
                    await b.executar(`UPDATE ${PUB()}.projeto_atividades SET DESCRICAO = :desc, LIG_ID_PROJETO = :projeto WHERE ID_ATIVIDADE = :id`, { desc: descA, projeto: projeto.id, id: ativ.id });
                    r.alterados += 1;
                    await registrar(req, 'projeto_atividades', 'Atividade do projeto', ativ.id, 'A', { descricao: ativ.descricao, projeto: ativ.projeto }, { descricao: descA, projeto: projeto.id }, { descricao: 'Descrição', projeto: 'Projeto' });
                }
                r.atividades += 1;
            }
        }
    }
    return r;
}

// ------------------------------------------------------------------------------------------- clientes

const UF_CODIGO = { RO: 11, AC: 12, AM: 13, RR: 14, PA: 15, AP: 16, TO: 17, MA: 21, PI: 22, CE: 23, RN: 24, PB: 25, PE: 26, AL: 27, SE: 28, BA: 29, MG: 31,
    ES: 32, RJ: 33, SP: 35, PR: 41, SC: 42, RS: 43, MS: 50, MT: 51, GO: 52, DF: 53 };
const ESTADO_NOME = { 'SAO PAULO': 'SP', 'RIO DE JANEIRO': 'RJ', 'MINAS GERAIS': 'MG', AMAZONAS: 'AM', PARANA: 'PR', 'SANTA CATARINA': 'SC', 'RIO GRANDE DO SUL': 'RS', BAHIA: 'BA',
    'DISTRITO FEDERAL': 'DF', GOIAS: 'GO', PERNAMBUCO: 'PE', CEARA: 'CE', PARA: 'PA', 'ESPIRITO SANTO': 'ES', 'MATO GROSSO': 'MT', 'MATO GROSSO DO SUL': 'MS', RONDONIA: 'RO',
    RORAIMA: 'RR', ACRE: 'AC', AMAPA: 'AP', TOCANTINS: 'TO', MARANHAO: 'MA', PIAUI: 'PI', 'RIO GRANDE DO NORTE': 'RN', PARAIBA: 'PB', ALAGOAS: 'AL', SERGIPE: 'SE' };
const so = (v) => String(v ?? '').replace(/\D/g, '');

/** Telefone do ProJuris → formato do SAX ((00)00000-0000), como telefoneProJurisToSax do desktop; vazio fica vazio. */
function telefone(t) {
    let n = so(t);
    if (!n) return '';
    if (n.length < 10) n = n.padStart(11, '0');
    if (n.length === 10) n = `${n.slice(0, 2)}0${n.slice(2)}`;
    n = n.slice(0, 11);
    if (String(t).trim().startsWith('0800')) return `(${n.slice(0, 4)})${n.slice(4, 7)}-${n.slice(7)}`;
    return `(${n.slice(0, 2)})${n.slice(2, 7)}-${n.slice(7)}`;
}

function documentoFormatado(d) {
    const n = so(d);
    if (n.length === 14) return `${n.slice(0, 2)}.${n.slice(2, 5)}.${n.slice(5, 8)}/${n.slice(8, 12)}-${n.slice(12)}`;
    if (n.length === 11) return `${n.slice(0, 3)}.${n.slice(3, 6)}.${n.slice(6, 9)}-${n.slice(9)}`;
    return n;
}

function siglaUf(estado) {
    const v = c.semAcento(estado).trim().toUpperCase();
    if (UF_CODIGO[v]) return v;
    return ESTADO_NOME[v] || '';
}

/** Dados do cliente a gravar a partir da pessoa do ProJuris. */
function dadosDoCliente(p) {
    const nome = texto(p.nomePessoa) || 'PROJURIS - SEM NOME';
    const razao = texto(p.razaoSocial);
    const tels = texto(p.telefone);
    const [t1, t2] = tels.includes('/') ? tels.split('/').map((x) => x.trim()) : [tels, tels];
    const cidade = p.cidade && typeof p.cidade === 'object' ? texto(p.cidade.valor) : texto(p.cidade);
    const estado = siglaUf(p.estado && typeof p.estado === 'object' ? (p.estado.sigla || p.estado.valor) : p.estado);
    // O ProJuris devolve o documento em "cpfCnpj" (o mesmo campo lido pelo desktop em uIntegracaoProJuris.pas)
    const doc = so(p.cpfCnpj ?? p.cpfOuCnpj);
    const cep = so(p.cep);
    return {
        nome: nome.slice(0, 100),
        apelido: (razao && razao !== 'null' ? razao : nome).slice(0, 100),
        cpf: documentoFormatado(doc).slice(0, 20),
        fis_jur: doc.length === 14 ? 'J' : 'F',
        email: texto(p.email),
        celular: telefone(t1 || tels),
        telefone_com: telefone(t2 || t1 || tels),
        endereco: texto(p.logradouro).slice(0, 100),
        numero: texto(p.numero).slice(0, 10),
        bairro: texto(p.bairro).slice(0, 100),
        complemento: texto(p.complemento).slice(0, 255),
        cep: cep.length === 8 ? `${cep.slice(0, 5)}-${cep.slice(5)}` : '',
        cidade: cidade.slice(0, 50),
        estado,
    };
}

async function codigoIbge(cidade, uf) {
    if (!cidade || !UF_CODIGO[uf]) return 0;
    const nomes = [...new Set([cidade.toUpperCase(), c.semAcento(cidade).toUpperCase()])];
    const [l] = await b.consultar(`SELECT CODIGO_IBGE AS ibge FROM ${PUB()}.municipios WHERE UF = :uf AND UPPER(NOME) IN (:nomes) LIMIT 1`, { uf: String(UF_CODIGO[uf]), nomes });
    return l ? Number(l.ibge) || 0 : 0;
}

const ROTULOS_CLIENTE = {
    nome: 'Nome', apelido: 'Nome fantasia', cpf: 'CPF/CNPJ', email: 'E-mail', celular: 'Celular', telefone_com: 'Telefone comercial', endereco: 'Endereço',
    numero: 'Número', bairro: 'Bairro', complemento: 'Complemento', cep: 'CEP', cidade: 'Cidade', estado: 'UF', projuris_id: 'Código ProJuris',
};

/** Grava (inclui ou atualiza) o cliente da pessoa do ProJuris; devolve { codigo, acao }. */
async function gravarCliente(pessoa, { req } = {}) {
    const id = Number(pessoa.codigoPessoa);
    const d = dadosDoCliente(pessoa);
    const ibge = await codigoIbge(d.cidade, d.estado);
    const hoje = b.agora().data;
    let [atual] = await b.consultar(`SELECT CODIGO AS codigo, NOME AS nome, APELIDO AS apelido, CPF AS cpf, EMAIL AS email, CELULAR AS celular, TELEFONE_COM AS telefone_com,
		ENDERECO AS endereco, NUMERO AS numero, BAIRRO AS bairro, COMPLEMENTO AS complemento, CEP AS cep, CIDADE AS cidade, ESTADO AS estado, PROJURIS_ID AS projuris_id
		FROM ${PUB()}.cad_clie WHERE PROJURIS_ID = :id ORDER BY CODIGO LIMIT 1`, { id });
    if (!atual && so(d.cpf).length >= 11) {
        // Cliente já cadastrado no SAX com o mesmo CPF/CNPJ e sem vínculo: liga em vez de duplicar
        const iguais = await b.consultar(`SELECT CODIGO AS codigo, NOME AS nome, APELIDO AS apelido, CPF AS cpf, EMAIL AS email, CELULAR AS celular, TELEFONE_COM AS telefone_com,
			ENDERECO AS endereco, NUMERO AS numero, BAIRRO AS bairro, COMPLEMENTO AS complemento, CEP AS cep, CIDADE AS cidade, ESTADO AS estado, PROJURIS_ID AS projuris_id
			FROM ${PUB()}.cad_clie WHERE REPLACE(REPLACE(REPLACE(CPF, '.', ''), '-', ''), '/', '') = :doc AND IFNULL(PROJURIS_ID, 0) = 0 ORDER BY CODIGO LIMIT 2`, { doc: so(d.cpf) });
        if (iguais.length === 1) [atual] = iguais;
    }
    const valores = {
        ...d, ibge, hoje, id, email_fiscal: d.email, email_c: d.email,
    };
    if (atual) {
        const antes = { ...atual };
        await b.executar(`UPDATE ${PUB()}.cad_clie SET NOME = :nome, APELIDO = :apelido, CPF = IF(:cpf = '', CPF, :cpf), FIS_JUR = IF(:cpf = '', FIS_JUR, :fis_jur), EMAIL = :email, EMAIL_FISCAL = :email_fiscal, EMAIL_C = :email_c,
			CELULAR = IF(:celular = '', CELULAR, :celular), TELEFONE_COM = IF(:telefone_com = '', TELEFONE_COM, :telefone_com), ENDERECO = :endereco, NUMERO = :numero,
			BAIRRO = :bairro, COMPLEMENTO = :complemento, CEP = IF(:cep = '', CEP, :cep), CIDADE = :cidade, ESTADO = IF(:estado = '', ESTADO, :estado),
			COD_CIDADE_IBGE = IF(:ibge = 0, COD_CIDADE_IBGE, :ibge), DATA_RECAD = :hoje, PROJURIS_ID = :id WHERE CODIGO = :codigo`, { ...valores, codigo: atual.codigo });
        const depois = { ...d, cpf: d.cpf || atual.cpf, celular: d.celular || atual.celular, telefone_com: d.telefone_com || atual.telefone_com, cep: d.cep || atual.cep, estado: d.estado || atual.estado, projuris_id: id };
        delete depois.fis_jur;
        await registrar(req, 'cad_clie', 'Cliente', atual.codigo, 'A', antes, depois, ROTULOS_CLIENTE);
        return { codigo: atual.codigo, acao: 'A' };
    }
    const codigo = await b.inserir(`INSERT INTO ${PUB()}.cad_clie (NOME, APELIDO, CPF, FIS_JUR, EMAIL, EMAIL_FISCAL, EMAIL_C, CELULAR, TELEFONE_COM, ENDERECO, NUMERO, BAIRRO,
		COMPLEMENTO, CEP, CIDADE, ESTADO, PAIS, COD_CIDADE_IBGE, DATA_CADASTRO, ATIVO, PROJURIS_ID, OBSERVACOES, OBS_BANCARIA, OBS_COMERCIAL1, OBS_COMERCIAL2, OBS_COMERCIAL3, OBS_PESSOAL)
		VALUES (:nome, :apelido, :cpf, :fis_jur, :email, :email_fiscal, :email_c, :celular, :telefone_com, :endereco, :numero, :bairro, :complemento, :cep, :cidade, :estado, '1058',
		:ibge, :hoje, 'S', :id, '', '', '', '', '', '')`, valores);
    const depois = { ...d, projuris_id: id };
    delete depois.fis_jur;
    await registrar(req, 'cad_clie', 'Cliente', codigo, 'I', null, depois, ROTULOS_CLIENTE);
    return { codigo, acao: 'I' };
}

async function sincronizarPessoa(conf, id, opcoes) {
    const pessoa = await http.chamar(conf, `/adv-service/pessoa/${Number(id)}`);
    return gravarCliente(pessoa, opcoes);
}

/** Pessoas alteradas desde a última passada, em partes (PAGINAS_CLIENTES_POR_RODADA páginas por rodada). */
async function clientes(conf, { req, completo = false } = {}) {
    const ctl = (await controle(conf.empresaId, 'CLIENTES')) || {};
    const inicioPassada = ctl.cursor_texto && ctl.cursor_texto.includes('|') ? ctl.cursor_texto.split('|')[1] : dataHora(new Date());
    let pagina = ctl.cursor_texto && ctl.cursor_texto.includes('|') ? Number(ctl.cursor_texto.split('|')[0]) || 0 : 0;
    const desdeTexto = ctl.cursor_data || (conf.ultimaAtualizacaoCliente ? dataHora(new Date(conf.ultimaAtualizacaoCliente)) : '');
    // Um dia de folga sobre a passada anterior (alterações durante a passada não se perdem)
    const desde = desdeTexto ? Date.parse(desdeTexto.replace(' ', 'T')) - 86400000 : 0;
    const r = { lidos: 0, incluidos: 0, alterados: 0, erros: [], terminou: false };
    for (let n = 0; completo || n < PAGINAS_CLIENTES_POR_RODADA; n += 1) {
        const dados = await http.chamar(conf, '/adv-service/pessoa/consulta-completa', {
            metodo: 'POST', repetirEmFalha: true, query: { 'executar-contagem': 'false', pagina, 'quan-registros': http.POR_PAGINA },
            corpo: { flagHabilitado: true, ...(desde ? { atualizadoDesde: desde } : {}) },
        });
        const lista = dados && Array.isArray(dados.pessoasDadosBasicos) ? dados.pessoasDadosBasicos : [];
        for (const item of lista) {
            r.lidos += 1;
            try {
                const g = await sincronizarPessoa(conf, item.codigoPessoa, { req });
                if (g.acao === 'I') r.incluidos += 1; else r.alterados += 1;
            } catch (erro) {
                r.erros.push(`pessoa ${item.codigoPessoa}: ${erro.message}`);
            }
        }
        pagina += 1;
        if (lista.length < http.POR_PAGINA) { r.terminou = true; break; }
    }
    if (r.terminou) {
        await gravarControle(conf.empresaId, 'CLIENTES', { cursorData: inicioPassada, cursorTexto: '' });
        await b.executar(`UPDATE ${PRI()}.integracao_projuris SET DATA_ULTIMA_ATUALIZACAO_CLIENTE = :data WHERE ID = :id`, { data: inicioPassada, id: conf.id });
    } else {
        await gravarControle(conf.empresaId, 'CLIENTES', { cursorTexto: `${pagina}|${inicioPassada}` });
    }
    return r;
}

// ------------------------------------------------------------------------------------------- títulos

async function registrarErroTitulo(empresaId, { projurisId, parcelaId = 0, identificador = '', valor = 0, vencimento = null, motivo }) {
    await b.executar(`INSERT INTO ${FIN()}.projuris_titulo_erro (EMPRESA_ID, PROJURIS_ID, PARCELA_PROJURIS_ID, IDENTIFICADOR, VALOR, VENCIMENTO, MOTIVO, TENTATIVAS,
		PRIMEIRA_OCORRENCIA, ULTIMA_OCORRENCIA, SITUACAO)
		VALUES (:empresa, :projuris, :parcela, :ident, :valor, :venc, :motivo, 1, NOW(), NOW(), 'P')
		ON DUPLICATE KEY UPDATE MOTIVO = VALUES(MOTIVO), VALOR = VALUES(VALOR), VENCIMENTO = VALUES(VENCIMENTO), IDENTIFICADOR = VALUES(IDENTIFICADOR),
		TENTATIVAS = IF(SITUACAO = 'P', TENTATIVAS + 1, 1), PRIMEIRA_OCORRENCIA = IF(SITUACAO = 'P', PRIMEIRA_OCORRENCIA, NOW()), ULTIMA_OCORRENCIA = NOW(),
		SITUACAO = 'P', RESOLVIDO_EM = NULL`, {
        empresa: Number(empresaId), projuris: Number(projurisId), parcela: Number(parcelaId) || 0, ident: texto(identificador).slice(0, 60),
        valor: c.r2(valor), venc: vencimento || null, motivo: String(motivo).slice(0, 2000),
    });
}

async function resolverErroTitulo(projurisId, parcelaId) {
    await b.executar(`UPDATE ${FIN()}.projuris_titulo_erro SET SITUACAO = 'R', RESOLVIDO_EM = NOW()
		WHERE PROJURIS_ID = :projuris AND PARCELA_PROJURIS_ID IN (0, :parcela) AND SITUACAO = 'P'`, { projuris: Number(projurisId), parcela: Number(parcelaId) || 0 });
}

/** Tipos de recebimento com código do ProJuris (tipo de pagamento + conta da conta movimento). */
async function tiposDeRecebimento() {
    const linhas = await b.consultar(`SELECT tr.CODIGO AS codigo, tr.FILIAL AS filial, tr.PROJURIS_ID AS tipo, cm.PROJURIS_ID AS conta, IFNULL(tr.ATIVO, 'S') AS ativo
		FROM ${FIN()}.tip_rece tr JOIN ${FIN()}.ct_mvto cm ON cm.CODIGO = tr.CONTA
		WHERE IFNULL(tr.PROJURIS_ID, '') <> '' ORDER BY (IFNULL(tr.ATIVO, 'S') = 'S') DESC, tr.CODIGO`);
    return linhas.map((l) => ({ ...l, tipo: c.tipoPagamento(l.tipo), conta: texto(l.conta) }));
}

async function idPorProjuris(sql, id) {
    const [l] = await b.consultar(sql, { id: String(id) });
    return l ? l : null;
}

/** Monta o título do SAX de uma parcela do ProJuris; devolve { dados } ou { motivo }. */
async function montarTitulo(conf, json, parcela, cache) {
    const tipo = c.tipoPagamento(parcela.pagamentoTipo);
    const conta = parcela.conta && parcela.conta.chave !== undefined && parcela.conta.chave !== null ? String(parcela.conta.chave) : '';
    if (!cache.tipos) cache.tipos = await tiposDeRecebimento();
    const tr = cache.tipos.find((x) => x.tipo === tipo && x.conta === conta);
    if (!tr) {
        return { motivo: `Tipo de recebimento não encontrado para o pagamento "${parcela.pagamentoTipo || '(vazio)'}" na conta ${conta || '(vazia)'}${parcela.conta && parcela.conta.valor ? ` (${parcela.conta.valor})` : ''} do ProJuris: informe o código do ProJuris no tipo de recebimento e na conta movimento dele.` };
    }
    const pessoaId = json.fonecedorPessoa ? Number(json.fonecedorPessoa.chave) : 0;
    if (!pessoaId) return { motivo: 'O título do ProJuris não tem cliente (favorecido).' };
    let cliente = await idPorProjuris(`SELECT CODIGO AS codigo FROM ${PUB()}.cad_clie WHERE PROJURIS_ID = :id ORDER BY CODIGO LIMIT 1`, pessoaId);
    if (!cliente) {
        try { cliente = await sincronizarPessoa(conf, pessoaId, {}); } catch (erro) { return { motivo: `Cliente ${pessoaId} do ProJuris não pôde ser cadastrado: ${erro.message}.` }; }
    }
    let atividade = 0; let projeto = 0; let centro = 0;
    const unidade = json.unidadeOrganizacional ? Number(json.unidadeOrganizacional.chave) : 0;
    if (unidade) {
        const at = await idPorProjuris(`SELECT a.ID_ATIVIDADE AS id, a.LIG_ID_PROJETO AS projeto FROM ${PUB()}.projeto_atividades a WHERE a.PROJURIS_ID = :id ORDER BY a.ID_ATIVIDADE LIMIT 1`, unidade);
        if (at) { atividade = Number(at.id); projeto = Number(at.projeto) || 0; }
        const pj = projeto
            ? await idPorProjuris(`SELECT ID_PROJETO AS id, IFNULL(ID_CENTROCUSTO, 0) AS centro FROM ${PUB()}.projeto WHERE ID_PROJETO = :id`, projeto)
            : await idPorProjuris(`SELECT ID_PROJETO AS id, IFNULL(ID_CENTROCUSTO, 0) AS centro FROM ${PUB()}.projeto WHERE PROJURIS_ID = :id ORDER BY ID_PROJETO LIMIT 1`, unidade);
        if (pj) { projeto = Number(pj.id); centro = Number(pj.centro) || 0; }
        if (!centro) {
            const cc = await idPorProjuris(`SELECT CODIGO AS id FROM ${PRI()}.centro_custo WHERE PROJURIS_ID = :id ORDER BY CODIGO LIMIT 1`, unidade);
            if (cc) centro = Number(cc.id);
        }
    }
    let plano = 0;
    const pc = c.planoConta(json);
    if (pc && pc.chave !== undefined && pc.chave !== null) {
        const pl = await idPorProjuris(`SELECT CODIGO AS id FROM ${PRI()}.plano_financeiro WHERE PROJURIS_ID = :id ORDER BY CODIGO LIMIT 1`, pc.chave);
        if (pl) plano = Number(pl.id);
    }
    let vendedor = 0;
    const resp = Array.isArray(json.usuariosResponsaveis) && json.usuariosResponsaveis[0];
    if (resp && resp.chave !== undefined && resp.chave !== null) {
        const v = await idPorProjuris(`SELECT CODIGO AS id FROM ${PUB()}.cad_vend WHERE PROJURIS_ID = :id ORDER BY CODIGO LIMIT 1`, resp.chave);
        if (!v) return { motivo: `Vendedor/responsável "${resp.chave}"${resp.valor ? ` (${resp.valor})` : ''} do ProJuris não encontrado: informe o código do ProJuris no cadastro do colaborador.` };
        vendedor = Number(v.id);
    }
    const lancamento = c.msParaData(json.data) || b.agora().data;
    const vencimento = c.msParaData(parcela.dataVencimento);
    if (!vencimento) return { motivo: 'A parcela do ProJuris não tem vencimento.' };
    const valor = c.r2(c.numero(parcela.valorPagamento));
    if (!(valor > 0)) return { motivo: 'A parcela do ProJuris está sem valor.' };
    const numeroParcela = Number(parcela.numeroParcela) || 1;
    return {
        dados: {
            filial: Number(tr.filial) > 0 ? Number(tr.filial) : conf.empresaId,
            documento: `${c.documento(json)}-${numeroParcela}`.slice(0, 50), cliente: Number(cliente.codigo), valor, vencimento, lancamento,
            competencia: b.competencia(lancamento), parcela: numeroParcela, tipoRecebimento: Number(tr.codigo), plano, centro, projeto, atividade, vendedor,
            historico: b.ascii(`Importado do ProJuris: ${texto(json.identificador)} parcela ${numeroParcela}`),
        },
    };
}

async function inserirTitulo(d, json, parcela, req) {
    return b.emTransacao(null, async (t) => {
        const codigo = await b.inserir(`INSERT INTO ${FIN()}.ct_receb (FILIAL, DOCUMENTO, CLIENTE, VALOR, VALOR_ORIGINAL, VENCIMENTO, HISTORICO, CENTRO_CUSTO, SERIE, DEPART,
			TIPO_RECEBIMENTO, COMPETENCIA, IMPRESSO, EM_REMESSA, PARCIAL, VENDEDOR, DATA_LANCAMENTO, DESCONTO, JUROS, ACRESCIMO, CHAVE_MVTO, PARCELA,
			PROVISAO, AGRUP_ORIGEM, AGRUP_DESTINO, ID_PROJETO, ID_ATIVIDADE)
			VALUES (:filial, :documento, :cliente, :valor, :valor, :vencimento, :historico, :plano, 0, :centro, :tipoRecebimento, :competencia, 'N', 'N', 'N',
			:vendedor, :lancamento, 0, 0, 0, 0, :parcela, 'N', 0, 0, NULLIF(:projeto, 0), NULLIF(:atividade, 0))`, d, t); // baixas-somente-leitura: título novo em aberto
        await b.inserir(`INSERT INTO ${FIN()}.ct_receb_projuris (CONTA_RECEBER_ID, PROJURIS_ID, PARCELA_PROJURIS_ID, JSON) VALUES (:conta, :id, :parcela, :json)`,
            { conta: codigo, id: Number(json.codigoReceitaDespesa), parcela: Number(parcela.codigoPagamento), json: JSON.stringify(json) }, t);
        return codigo;
    }).then(async (codigo) => {
        await auditoria.registrar(reqSistema(req), {
            tabela: 'ct_receb', entidade: 'Título a receber', registroId: codigo, acao: 'I', descricao: `importado do ProJuris ${texto(json.identificador)}`,
            depois: { documento: d.documento, cliente: d.cliente, valor: d.valor, vencimento: d.vencimento, empresa: d.filial, projuris: `${json.codigoReceitaDespesa}/${parcela.codigoPagamento}` },
            rotulos: { documento: 'Documento', cliente: 'Cliente', valor: 'Valor', vencimento: 'Vencimento', empresa: 'Empresa', projuris: 'Título/parcela ProJuris' },
        });
        return codigo;
    });
}

/**
 * Importa as parcelas em aberto e sem vínculo de um título do ProJuris. Devolve { importados, ligados, ja, erros }.
 */
async function importarReceita(conf, codigoReceita, { req, cache = {} } = {}) {
    const r = { importados: 0, ligados: 0, ja: 0, erros: 0 };
    let json;
    try {
        json = await http.chamar(conf, `/adv-service/receita-despesa/${Number(codigoReceita)}`);
    } catch (erro) {
        await registrarErroTitulo(conf.empresaId, { projurisId: codigoReceita, motivo: `Não foi possível ler o título no ProJuris: ${erro.message}.` });
        r.erros += 1;
        return r;
    }
    if (json && json.planoContaNatureza && json.planoContaNatureza !== 'RECEITA') return r;
    const vinculos = await b.consultar(`SELECT p.ID AS id, p.CONTA_RECEBER_ID AS titulo, p.PARCELA_PROJURIS_ID AS parcela, IFNULL(p.JSON, '') = '' AS sem_json
		FROM ${FIN()}.ct_receb_projuris p WHERE p.PROJURIS_ID = :id`, { id: Number(codigoReceita) });
    const ligadas = new Map(vinculos.map((v) => [Number(v.parcela), v]));
    if (vinculos.some((v) => Number(v.sem_json) === 1)) {
        await b.executar(`UPDATE ${FIN()}.ct_receb_projuris SET JSON = :json WHERE PROJURIS_ID = :id`, { json: JSON.stringify(json), id: Number(codigoReceita) });
    }
    // Baixa/estorno ainda na fila para um título deste: espera a fila (a baixa parcial vai ligar o restante)
    if (vinculos.length) {
        const [pend] = await b.consultar(`SELECT COUNT(*) AS qtd FROM ${PRI()}.pendencias_integracao WHERE API = 'PROJURIS' AND OBJETO = 'CONTA_RECEBER' AND ID_OBJETO IN (:titulos)`,
            { titulos: vinculos.map((v) => Number(v.titulo)) });
        if (Number(pend && pend.qtd) > 0) return r;
    }
    for (const parcela of c.parcelas(json)) {
        const pid = Number(parcela.codigoPagamento);
        if (ligadas.has(pid)) { r.ja += 1; await resolverErroTitulo(codigoReceita, pid); continue; }
        if (parcela.baixado) continue; // baixadas no ProJuris não são importadas (como o desktop)
        const valor = c.r2(c.numero(parcela.valorPagamento));
        // Restante de baixa parcial feita no SAX (título sem vínculo do mesmo cliente/documento): liga em vez de importar
        let restante = null;
        for (const v of vinculos) {
            const [orig] = await b.consultar(`SELECT CODIGO AS codigo, CLIENTE AS cliente, TRIM(DOCUMENTO) AS documento FROM ${FIN()}.ct_receb WHERE CODIGO = :c AND IFNULL(PARCIAL, 'N') = 'S'`, { c: Number(v.titulo) });
            if (orig) { restante = await fila.acharTituloRestante(orig, valor); if (restante) break; }
        }
        if (restante) {
            await b.inserir(`INSERT INTO ${FIN()}.ct_receb_projuris (CONTA_RECEBER_ID, PROJURIS_ID, PARCELA_PROJURIS_ID, JSON) VALUES (:conta, :id, :parcela, :json)`,
                { conta: Number(restante.codigo), id: Number(codigoReceita), parcela: pid, json: JSON.stringify(json) });
            r.ligados += 1;
            await resolverErroTitulo(codigoReceita, pid);
            continue;
        }
        try {
            const m = await montarTitulo(conf, json, parcela, cache);
            if (m.motivo) {
                await registrarErroTitulo(conf.empresaId, { projurisId: codigoReceita, parcelaId: pid, identificador: json.identificador, valor, vencimento: c.msParaData(parcela.dataVencimento) || null, motivo: m.motivo });
                r.erros += 1;
                continue;
            }
            await inserirTitulo(m.dados, json, parcela, req);
            await resolverErroTitulo(codigoReceita, pid);
            r.importados += 1;
        } catch (erro) {
            const repetido = /Duplicate entry/i.test(erro.message || '');
            if (repetido) { r.ja += 1; continue; } // outra rotina importou ao mesmo tempo
            await registrarErroTitulo(conf.empresaId, { projurisId: codigoReceita, parcelaId: pid, identificador: json.identificador, valor, vencimento: c.msParaData(parcela.dataVencimento) || null, motivo: `Erro ao gravar: ${erro.message}` });
            r.erros += 1;
        }
    }
    return r;
}

/** Títulos emitidos no período (ou desde a última passada). periodo: { de, ate } em 'AAAA-MM-DD'. */
async function titulos(conf, { req, periodo = null } = {}) {
    const ctl = (await controle(conf.empresaId, 'TITULOS')) || {};
    const inicio = new Date();
    let de = periodo && periodo.de;
    let ate = periodo && periodo.ate;
    if (!de) {
        const base = ctl.cursor_data ? new Date(ctl.cursor_data.replace(' ', 'T')) : new Date(Date.now() - PRIMEIRA_BUSCA_DIAS * 86400000);
        de = dataHora(new Date(base.getTime() - FOLGA_TITULOS_DIAS * 86400000)).slice(0, 10);
    }
    if (!ate) ate = dataHora(inicio).slice(0, 10);
    const r = { de, ate, lidos: 0, importados: 0, ligados: 0, ja: 0, erros: 0 };
    const cache = {};
    await http.paginar(conf, '/adv-service/receita-despesa/consulta', {
        chave: 'receitaDespesaConsultaResultadoWs',
        corpo: { dataPeridoInicio: c.dataParaMs(de), dataPeridoFim: c.dataParaMs(ate) + 86399999, planoContaNatureza: 'RECEITA', dataFiltro: 'EMISSAO' },
        aoReceber: async (lista) => {
            for (const item of lista) {
                if (texto(item.tipoReceitaDespesa) && item.tipoReceitaDespesa !== 'R') continue;
                r.lidos += 1;
                const x = await importarReceita(conf, item.codigoReceitaDespesa, { req, cache });
                r.importados += x.importados; r.ligados += x.ligados; r.ja += x.ja; r.erros += x.erros;
            }
        },
    });
    if (!periodo) await gravarControle(conf.empresaId, 'TITULOS', { cursorData: dataHora(inicio) });
    return r;
}

// ------------------------------------------------------------------------------------------- conferência (diferenças)

async function gravarDiferenca(empresaId, tit, tipo, dados) {
    await b.executar(`INSERT INTO ${FIN()}.projuris_diferenca (EMPRESA_ID, CONTA_RECEBER_ID, PROJURIS_ID, PARCELA_PROJURIS_ID, TIPO, VALOR_SAX, VALOR_PROJURIS,
		VENCIMENTO_SAX, VENCIMENTO_PROJURIS, DETALHE, SITUACAO, DETECTADA_EM, ATUALIZADA_EM)
		VALUES (:empresa, :titulo, :projuris, :parcela, :tipo, :valor_sax, :valor_pj, :venc_sax, :venc_pj, :detalhe, 'P', NOW(), NOW())
		ON DUPLICATE KEY UPDATE VALOR_PROJURIS = VALUES(VALOR_PROJURIS), VENCIMENTO_PROJURIS = VALUES(VENCIMENTO_PROJURIS), VALOR_SAX = VALUES(VALOR_SAX),
		VENCIMENTO_SAX = VALUES(VENCIMENTO_SAX), DETALHE = VALUES(DETALHE), ATUALIZADA_EM = NOW(),
		SITUACAO = IF(SITUACAO = 'R', 'P', SITUACAO), DETECTADA_EM = IF(SITUACAO = 'R', NOW(), DETECTADA_EM)`, {
        empresa: Number(empresaId), titulo: Number(tit.codigo), projuris: Number(tit.projuris_id), parcela: Number(tit.parcela_id), tipo,
        valor_sax: dados.valorSax ?? null, valor_pj: dados.valorPj ?? null, venc_sax: dados.vencSax || null, venc_pj: dados.vencPj || null, detalhe: String(dados.detalhe || '').slice(0, 500),
    });
}

async function resolverDiferencas(titulo, exceto = []) {
    await b.executar(`UPDATE ${FIN()}.projuris_diferenca SET SITUACAO = 'R', ATUALIZADA_EM = NOW() WHERE CONTA_RECEBER_ID = :titulo AND SITUACAO = 'P'
		${exceto.length ? 'AND TIPO NOT IN (:exceto)' : ''}`, { titulo: Number(titulo), exceto });
}

/** Confere uma parte dos títulos em aberto ligados ao ProJuris (cursor pelo código do título do ProJuris). */
async function conferir(conf, { empresas = [conf.empresaId], limite = TITULOS_CONFERIDOS_POR_RODADA } = {}) {
    const ctl = (await controle(conf.empresaId, 'CONFERENCIA')) || {};
    const desde = Number(ctl.cursor_texto) || 0;
    const linhas = await b.consultar(`SELECT cr.CODIGO AS codigo, cr.FILIAL AS filial, cr.VALOR AS valor, DATE_FORMAT(cr.VENCIMENTO, '%Y-%m-%d') AS vencimento,
		IFNULL(cr.PARCIAL, 'N') AS parcial, p.PROJURIS_ID AS projuris_id, p.PARCELA_PROJURIS_ID AS parcela_id, DATE_FORMAT(p.DATA_BAIXA, '%Y-%m-%d') AS data_baixa_projuris
		FROM ${FIN()}.ct_receb_projuris p JOIN ${FIN()}.ct_receb cr ON cr.CODIGO = p.CONTA_RECEBER_ID
		WHERE IFNULL(cr.VALOR_PAGO, 0) = 0 AND IFNULL(cr.AGRUP_DESTINO, 0) = 0 AND cr.FILIAL IN (:empresas) AND p.PROJURIS_ID > :desde
		  AND p.PROJURIS_ID IN (SELECT x.PROJURIS_ID FROM (SELECT DISTINCT p2.PROJURIS_ID FROM ${FIN()}.ct_receb_projuris p2 JOIN ${FIN()}.ct_receb c2 ON c2.CODIGO = p2.CONTA_RECEBER_ID
		        WHERE IFNULL(c2.VALOR_PAGO, 0) = 0 AND c2.FILIAL IN (:empresas) AND p2.PROJURIS_ID > :desde ORDER BY p2.PROJURIS_ID LIMIT ${Number(limite) || 150}) x)
		ORDER BY p.PROJURIS_ID, cr.CODIGO`, { empresas, desde });
    const r = { conferidos: 0, diferencas: 0 };
    const porReceita = new Map();
    for (const l of linhas) { if (!porReceita.has(l.projuris_id)) porReceita.set(l.projuris_id, []); porReceita.get(l.projuris_id).push(l); }
    let ultimo = desde;
    for (const [rid, tits] of porReceita) {
        let json = null; let naoExiste = false;
        try {
            json = await http.chamar(conf, `/adv-service/receita-despesa/${Number(rid)}`);
        } catch (erro) {
            if (erro.status === 404) naoExiste = true; else throw erro;
        }
        if (json) await b.executar(`UPDATE ${FIN()}.ct_receb_projuris SET JSON = :json WHERE PROJURIS_ID = :id`, { json: JSON.stringify(json), id: Number(rid) });
        for (const tit of tits) {
            r.conferidos += 1;
            const achadas = [];
            const base = { valorSax: c.r2(tit.valor), vencSax: tit.vencimento };
            if (naoExiste) {
                achadas.push(['NAO_ENCONTRADO', { ...base, detalhe: `O título ${rid} não existe mais no ProJuris (excluído ou renegociado lá).` }]);
            } else {
                const p = c.parcela(json, tit.parcela_id);
                if (!p) {
                    achadas.push(['PARCELA_REMOVIDA', { ...base, detalhe: `A parcela ${tit.parcela_id} não existe mais no título ${rid} do ProJuris.` }]);
                } else {
                    const valorPj = c.r2(c.numero(p.valorPagamento)); const vencPj = c.msParaData(p.dataVencimento);
                    if (p.baixado && !b.dataValida(tit.data_baixa_projuris)) {
                        achadas.push(['BAIXADO_PROJURIS', { ...base, valorPj: c.r2(c.numero(p.valorBaixa) || valorPj), vencPj: c.msParaData(p.dataBaixa), detalhe: 'Baixada no ProJuris e em aberto no SAX.' }]);
                    }
                    if (String(tit.parcial).toUpperCase() !== 'S' && Math.abs(valorPj - c.r2(tit.valor)) > 0.009) {
                        achadas.push(['VALOR', { ...base, valorPj, vencPj, detalhe: `Valor no MaestriaTech R$ ${b.moeda(tit.valor)}, no ProJuris R$ ${b.moeda(valorPj)}.` }]);
                    }
                    if (vencPj && vencPj !== tit.vencimento) {
                        achadas.push(['VENCIMENTO', { ...base, valorPj, vencPj, detalhe: `Vencimento no MaestriaTech ${b.dataBr(tit.vencimento)}, no ProJuris ${b.dataBr(vencPj)}.` }]);
                    }
                }
            }
            for (const [tipo, dados] of achadas) await gravarDiferenca(tit.filial, tit, tipo, dados);
            await resolverDiferencas(tit.codigo, achadas.map(([tipo]) => tipo));
            r.diferencas += achadas.length;
        }
        ultimo = Math.max(ultimo, Number(rid));
    }
    // Chegou ao fim: a próxima rodada recomeça do primeiro
    await gravarControle(conf.empresaId, 'CONFERENCIA', { cursorTexto: porReceita.size < (Number(limite) || 150) ? '0' : String(ultimo) });
    return r;
}

// ------------------------------------------------------------------------------------------- execução e avisos

const rodando = new Set();
const ultimosAvisos = new Map();

/** Usuários a avisar: quem tem a permissão (ativo e não bloqueado). */
async function usuariosComPermissao(codigo) {
    const linhas = await b.consultar(`SELECT DISTINCT p.VENDEDOR AS usuario FROM ${PRI()}.permissoes p JOIN ${PUB()}.cad_vend v ON v.CODIGO = p.VENDEDOR
		WHERE p.OPCOES = :codigo AND v.ATIVO = 'S' AND IFNULL(v.BLOQUEADO, 'N') <> 'S'`, { codigo }).catch(() => []);
    return linhas.map((l) => Number(l.usuario)).filter((n) => n > 0);
}

/** Aviso no sino (no máximo um a cada 6 horas por assunto). */
async function avisar(chave, permissao, { titulo, mensagem, link }) {
    const k = `${bancoEmpresa.prefixo()}:${chave}`;
    const agora = Date.now();
    if (ultimosAvisos.has(k) && agora - ultimosAvisos.get(k) < 6 * 3600000) return 0;
    ultimosAvisos.set(k, agora);
    const usuarios = await usuariosComPermissao(permissao);
    for (const u of usuarios) await notificacao.criar(u, { tipo: 'PROJURIS', titulo, mensagem, link, situacao: 'E' }).catch(() => {});
    return usuarios.length;
}

/**
 * Roda as sincronizações de uma empresa (configuração da integração). tipos: subconjunto de TIPOS.
 * Devolve { [tipo]: resultado | { erro } }.
 */
async function rodar(conf, { tipos = TIPOS, req = null, periodo = null, avisarErros = true, empresas = null } = {}) {
    const chave = `${bancoEmpresa.prefixo()}:${conf.conta || conf.id}`;
    if (rodando.has(chave)) return { ocupado: true };
    rodando.add(chave);
    const saida = {};
    try {
        for (const tipo of TIPOS.filter((t) => tipos.includes(t))) {
            const inicio = Date.now();
            await gravarControle(conf.empresaId, tipo, { ultimaExecucao: dataHora(new Date()), situacao: 'E' });
            try {
                let r;
                if (tipo === 'UNIDADES') r = await unidades(conf, { req });
                else if (tipo === 'CLIENTES') r = await clientes(conf, { req });
                else if (tipo === 'TITULOS') r = await titulos(conf, { req, periodo });
                else r = await conferir(conf, { empresas: empresas || [conf.empresaId] });
                const erros = Array.isArray(r.erros) ? r.erros.length : Number(r.erros) || 0;
                await gravarControle(conf.empresaId, tipo, {
                    ultimoSucesso: dataHora(new Date()), situacao: 'O', mensagem: JSON.stringify(r).slice(0, 4000), erros,
                    processados: Number(r.lidos ?? r.conferidos ?? r.centros) || 0, duracao: Date.now() - inicio,
                });
                saida[tipo] = r;
                if (avisarErros && tipo === 'TITULOS' && erros > 0) {
                    await avisar('titulos', '433.107', {
                        titulo: 'ProJuris: títulos não importados',
                        mensagem: `${erros} título(s) do ProJuris não puderam ser importados na última sincronização. Veja o motivo em Integrações > ProJuris > Títulos com erro.`,
                        link: 'param/integracoes/projuris',
                    });
                }
            } catch (erro) {
                await gravarControle(conf.empresaId, tipo, { situacao: 'F', mensagem: String(erro.message || erro), duracao: Date.now() - inicio });
                saida[tipo] = { erro: String(erro.message || erro) };
                if (!(erro instanceof http.ErroProJuris)) console.error(`[projuris] ${tipo}:`, erro);
                if (avisarErros) {
                    await avisar(`falha:${tipo}`, tipo === 'CLIENTES' ? '433.106' : '433.107', {
                        titulo: 'ProJuris: sincronização com erro',
                        mensagem: `A sincronização "${tipo.toLowerCase()}" com o ProJuris falhou: ${String(erro.message || erro).slice(0, 300)}`,
                        link: 'param/integracoes/projuris',
                    });
                }
            }
        }
        return saida;
    } finally {
        rodando.delete(chave);
    }
}

/** Rotina agendada: todas as empresas ligadas, uma vez por conta do ProJuris. */
async function rodarTodas(opcoes = {}) {
    const confs = await http.empresasAtivas();
    const porConta = new Map();
    for (const conf of confs) {
        if (!http.acessoCompleto(conf)) continue;
        if (!porConta.has(conf.conta)) porConta.set(conf.conta, { conf, empresas: [] });
        porConta.get(conf.conta).empresas.push(conf.empresaId);
    }
    const saida = [];
    for (const { conf, empresas } of porConta.values()) saida.push({ empresa: conf.empresaId, ...(await rodar(conf, { ...opcoes, empresas })) });
    return saida;
}

module.exports = {
    TIPOS, controle, gravarControle, unidades, clientes, titulos, conferir, rodar, rodarTodas, importarReceita, gravarCliente, dadosDoCliente, telefone,
    montarTitulo, usuariosComPermissao,
};
