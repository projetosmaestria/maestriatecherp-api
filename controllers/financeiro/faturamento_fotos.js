const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const formidable = require('formidable');
const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Fotos do faturamento (tiradas pelo aplicativo): arquivo em disco, registro em cad_nf_fotos.
 * Pasta: CAMINHO_FOTOS_FATURAMENTO (.env, opcional); senão parametros.FOTOS + /FATURAMENTO; senão
 * <pasta da API>/uploads/fotos_faturamento. Uma subpasta por nota.
 */

const TAMANHO_MAX = 10 * 1024 * 1024;
const MAX_ARQUIVOS = 20;
const PERMISSAO_NOTA_ENTRADA = '032.01';
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Faturamento &gt; 032 - Entradas';
const P = () => bancoEmpresa.prefixo();
const LOG = { tabela: 'cad_nf', entidade: 'Faturamento', rotulos: { foto: 'Foto' } };

const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });

function tipoImagem(buffer) {
    if (!Buffer.isBuffer(buffer) || buffer.length < 8) return null;
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return { mime: 'image/jpeg', ext: '.jpg' };
    if (buffer.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mime: 'image/png', ext: '.png' };
    return null;
}

async function pastaBase() {
    if (bancoEmpresa.config('CAMINHO_FOTOS_FATURAMENTO')) return bancoEmpresa.config('CAMINHO_FOTOS_FATURAMENTO');
    try {
        const [param] = await consultar(`SELECT CONVERT(FOTOS USING utf8) AS FOTOS FROM ${P()}_principal.parametros LIMIT 1`);
        const fotos = String((param && param.FOTOS) || '').replace(/\0/g, '').trim();
        if (fotos) return path.join(fotos, 'FATURAMENTO');
    } catch (e) { /* sem o parâmetro: pasta padrão */ }
    return path.join(__dirname, '..', '..', 'uploads', 'fotos_faturamento');
}

async function lerNota(id) {
    const [nf] = await consultar(`
        SELECT n.CODIGO, n.NUMERO_NF, t.ENT_SAI
          FROM ${P()}_principal.cad_nf n
          LEFT JOIN ${P()}_principal.transacoes t ON t.CODIGO = n.TRANSACAO AND t.FILIAL = n.FILIAL
         WHERE n.CODIGO = :id
    `, { id });
    return nf || null;
}

async function podeAlterar(req, nf) {
    if (nf.ENT_SAI !== 'E') return true;
    return helper.verificarPermissao(PERMISSAO_NOTA_ENTRADA, req.userId);
}

function semPermissao(res, acao) {
    return res.status(403).json({
        message: `Você não tem permissão para ${acao} fotos de notas de entrada.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar Acessar (032.01)</small>`,
    });
}

/** Lista das fotos de uma nota (formato do contrato). */
async function listar(nfId) {
    const linhas = await consultar(`
        SELECT f.ID, f.NOME_ARQUIVO, f.TAMANHO, f.MIME, DATE_FORMAT(f.DATA_HORA, '%Y-%m-%d %H:%i:%s') AS DATA_HORA,
               f.USUARIO_ID, COALESCE(NULLIF(TRIM(v.NOME), ''), v.APELIDO) AS USUARIO
          FROM ${P()}_principal.cad_nf_fotos f
          LEFT JOIN ${P()}_publico.cad_vend v ON v.CODIGO = f.USUARIO_ID
         WHERE f.NF_ID = :nfId
         ORDER BY f.ID
    `, { nfId });
    return linhas.map((l) => ({
        id: l.ID, nome: l.NOME_ARQUIVO, data: l.DATA_HORA, usuario: l.USUARIO || '', usuario_id: l.USUARIO_ID,
        tamanho: l.TAMANHO, mime: l.MIME, url: `/faturamentos/${helper.verificarCodificarPk(nfId)}/fotos/${l.ID}/arquivo`,
    }));
}

module.exports.listar = listar;

module.exports.index = async function (req, res) {
    try {
        const nfId = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
        if (!(await lerNota(nfId))) return res.status(404).json({ message: 'Faturamento não encontrado.' });
        res.json({ fotos: await listar(nfId) });
    } catch (erro) {
        console.error('Fotos do faturamento (listar):', erro);
        res.status(500).json({ message: 'Erro ao listar as fotos do faturamento.' });
    }
};

module.exports.enviar = async function (req, res) {
    let nf;
    try {
        const nfId = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
        nf = await lerNota(nfId);
        if (!nf) return res.status(404).json({ message: 'Faturamento não encontrado.' });
        if (!(await podeAlterar(req, nf))) return semPermissao(res, 'incluir');
    } catch (erro) {
        console.error('Fotos do faturamento (enviar):', erro);
        return res.status(500).json({ message: 'Erro ao enviar as fotos.' });
    }

    const form = new formidable.IncomingForm({ multiples: true, maxFiles: MAX_ARQUIVOS, maxFileSize: TAMANHO_MAX * MAX_ARQUIVOS });
    form.parse(req, async (erroForm, campos, arquivos) => {
        const lista = Object.values(arquivos || {}).flat().filter(Boolean);
        const gravados = [];
        try {
            if (erroForm) {
                const msg = /maxFiles/i.test(erroForm.message) ? `Envie até ${MAX_ARQUIVOS} fotos por vez.` : 'Não foi possível receber as fotos (tamanho total excedido ou envio interrompido).';
                return res.status(422).json({ message: msg, erros: [msg] });
            }
            if (!lista.length) return res.status(422).json({ message: 'Escolha a foto.', erros: ['Escolha a foto.'] });

            // Confere todos antes de gravar: se algum for inválido, nenhum é gravado
            const erros = [];
            const prontos = lista.map((arquivo, i) => {
                const nome = String(arquivo.originalFilename || `foto${i + 1}`).replace(/[\\/]/g, '_').slice(0, 255);
                if (arquivo.size > TAMANHO_MAX) { erros.push(`${nome}: a foto deve ter até 10 MB.`); return null; }
                const conteudo = fs.readFileSync(arquivo.filepath);
                const tipo = tipoImagem(conteudo);
                if (!tipo) { erros.push(`${nome}: o arquivo não é uma imagem JPG ou PNG (HEIC: converta para JPG).`); return null; }
                return { nome, conteudo, tipo, tamanho: conteudo.length };
            });
            if (erros.length) return res.status(422).json({ message: `Nenhuma foto foi gravada:<br>- ${erros.join('<br>- ')}`, erros });

            const pasta = path.join(await pastaBase(), String(nf.CODIGO));
            fs.mkdirSync(pasta, { recursive: true });
            const agora = new Date();
            const pad = (n) => String(n).padStart(2, '0');
            const dataHora = `${agora.getFullYear()}-${pad(agora.getMonth() + 1)}-${pad(agora.getDate())} ${pad(agora.getHours())}:${pad(agora.getMinutes())}:${pad(agora.getSeconds())}`;

            for (const foto of prontos) {
                const caminho = path.join(pasta, `${nf.CODIGO}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}${foto.tipo.ext}`);
                fs.writeFileSync(caminho, foto.conteudo);
                gravados.push(caminho);
                foto.caminho = caminho;
            }
            await db_principal.transaction(async (transaction) => {
                for (const foto of prontos) {
                    await db_principal.query(`
                        INSERT INTO ${P()}_principal.cad_nf_fotos (NF_ID, NOME_ARQUIVO, CAMINHO, TAMANHO, MIME, USUARIO_ID, DATA_HORA)
                        VALUES (:nf, :nome, :caminho, :tamanho, :mime, :usuario, :data)
                    `, { type: QueryTypes.INSERT, transaction, replacements: { nf: nf.CODIGO, nome: foto.nome, caminho: foto.caminho, tamanho: foto.tamanho, mime: foto.tipo.mime, usuario: Number(req.userId) || 0, data: dataHora } });
                }
            });
            gravados.length = 0;
            await auditoria.registrar(req, {
                ...LOG, registroId: nf.CODIGO, acao: 'A', antes: { foto: '' },
                depois: { foto: `${prontos.length} foto(s) incluída(s): ${prontos.map((f) => f.nome).join(', ')}` },
                descricao: `nº ${nf.NUMERO_NF}`,
            });
            res.json({ fotos: await listar(nf.CODIGO) });
        } catch (erro) {
            console.error('Fotos do faturamento (gravar):', erro);
            gravados.forEach((c) => fs.unlink(c, () => {}));
            res.status(500).json({ message: 'Erro ao gravar as fotos. Nenhuma foto foi gravada.' });
        } finally {
            lista.forEach((a) => a && a.filepath && fs.unlink(a.filepath, () => {}));
        }
    });
};

async function lerFoto(req) {
    const nfId = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
    const fotoId = Number(req.params.foto) || 0;
    const [foto] = await consultar(`SELECT * FROM ${P()}_principal.cad_nf_fotos WHERE ID = :fotoId AND NF_ID = :nfId`, { fotoId, nfId });
    return foto || null;
}

module.exports.arquivo = async function (req, res) {
    try {
        const foto = await lerFoto(req);
        if (!foto) return res.status(404).json({ message: 'Foto não encontrada.' });
        if (!fs.existsSync(foto.CAMINHO)) return res.status(404).json({ message: 'O arquivo da foto não foi encontrado no servidor.' });
        const nome = encodeURIComponent(foto.NOME_ARQUIVO || `foto${foto.ID}`);
        res.setHeader('Content-Type', foto.MIME || 'image/jpeg');
        res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename*=UTF-8''${nome}`);
        res.setHeader('Cache-Control', 'private, max-age=86400');
        fs.createReadStream(foto.CAMINHO).on('error', () => res.end()).pipe(res);
    } catch (erro) {
        console.error('Fotos do faturamento (arquivo):', erro);
        res.status(500).json({ message: 'Erro ao abrir a foto.' });
    }
};

module.exports.remover = async function (req, res) {
    try {
        const foto = await lerFoto(req);
        if (!foto) return res.status(404).json({ message: 'Foto não encontrada.' });
        const nf = await lerNota(foto.NF_ID);
        if (nf && !(await podeAlterar(req, nf))) return semPermissao(res, 'excluir');
        await db_principal.query(`DELETE FROM ${P()}_principal.cad_nf_fotos WHERE ID = :id`, { replacements: { id: foto.ID } });
        fs.unlink(foto.CAMINHO, () => {});
        await auditoria.registrar(req, {
            ...LOG, registroId: foto.NF_ID, acao: 'A', antes: { foto: foto.NOME_ARQUIVO }, depois: { foto: '' },
            rotulos: { foto: 'Foto excluída' }, descricao: nf ? `nº ${nf.NUMERO_NF}` : '',
        });
        res.json({ fotos: await listar(foto.NF_ID) });
    } catch (erro) {
        console.error('Fotos do faturamento (remover):', erro);
        res.status(500).json({ message: 'Erro ao excluir a foto.' });
    }
};
