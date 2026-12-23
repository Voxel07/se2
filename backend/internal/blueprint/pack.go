package blueprint

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"path"
	"strings"
	"time"
	"unicode"
)

// gridFile returns the grid file, or the one in a zip archive, as it is.
func gridFile(r io.ReaderAt, size int64) ([]byte, error) {
	var src io.Reader = io.NewSectionReader(r, 0, size)
	var magic [4]byte
	if n, _ := r.ReadAt(magic[:], 0); string(magic[:n]) == "PK\x03\x04" {
		f, err := openZip(r, size)
		if err != nil {
			return nil, err
		}
		defer f.Close()
		src = f
	} else if string(magic[:n]) != "VR3B" {
		return nil, errOtherFormat
	}
	b, err := io.ReadAll(io.LimitReader(src, maxEdited+1))
	if len(b) > maxEdited {
		return nil, errTooLarge
	}
	return b, err
}

// Info returns the .container-info in a zip archive, or nil.
func Info(r io.ReaderAt, size int64) []byte {
	zr, err := zip.NewReader(r, size)
	if err != nil {
		return nil
	}
	for _, f := range zr.File {
		if path.Base(f.Name) != ".container-info" || f.UncompressedSize64 > 64<<10 {
			continue
		}
		if src, err := f.Open(); err == nil {
			defer src.Close()
			b, _ := io.ReadAll(io.LimitReader(src, 64<<10))
			return b
		}
	}
	return nil
}

// version is what the game writes about itself into .container-info.
type version struct {
	Bundles map[string]string
	Version int
	Build   int
}

// info is .container-info, the file with a blueprint's title.
type info struct {
	Bundles map[string]string `json:"$Bundles"`
	Type    string            `json:"$Type"`
	Value   struct {
		Meta struct {
			UserInfo struct {
				DisplayName struct{ RawText string }
				Summary     string
				Tags        []string
			}
			BaseMetadata struct {
				Id               *string
				Title            string
				Description      string
				Visiblity        string // the game spells it like this
				Tags             []string
				IsSubscribed     bool
				VotesUp          int
				VotesDown        int
				Rating           int
				IsOwner          bool
				NumSubscriptions int
				Size             int
				OwnerName        *string
				CreatedAt        string
				UpdatedAt        string
				WorkshopURL      *string
				PreviewFilePath  string
				Dependencies     []string
			}
			GameVersion     int
			GameBuildNumber int
			LastEdited      string
			BlockCount      int
			PCU             int
		}
		AdditionalData struct{}
	} `json:"$Value"`
}

const (
	infoType     = "VRage:Keen.VRage.Library.Filesystem.StorageManagers.ContainerInfo`1<Game2:Keen.Game2.Client.GameSystems.Blueprints.BlueprintMetadata>"
	blueprintTag = "UGCBlueprintTypeTag"
)

func readVersion(b []byte) (v version, err error) {
	var i info
	if err := json.Unmarshal(b, &i); err != nil {
		return v, err
	}
	v = version{i.Bundles, i.Value.Meta.GameVersion, i.Value.Meta.GameBuildNumber}
	if len(v.Bundles) == 0 || v.Version == 0 {
		return v, errors.New("the file with the title names no version of the game")
	}
	return v, nil
}

// Pack puts a ship into a zip archive with one folder, to be unpacked into the
// game's folder for blueprints. oldInfo is the .container-info of the blueprint it
// was made from, and only tells the version of the game. It can be nil.
func (f *Files) Pack(w io.Writer, name string, pcu int, icon, oldInfo []byte, now time.Time) error {
	v, err := readVersion(oldInfo)
	if err != nil {
		v = blockLibrary().Version
	}
	i := info{Bundles: v.Bundles, Type: infoType}
	m := &i.Value.Meta
	m.UserInfo.DisplayName.RawText, m.BaseMetadata.Title = name, name
	m.UserInfo.Tags, m.BaseMetadata.Tags = []string{blueprintTag}, []string{blueprintTag}
	m.BaseMetadata.Visiblity = "Unlisted"
	stamp := now.Format("2006-01-02T15:04:05.0000000-07:00")
	m.BaseMetadata.CreatedAt, m.BaseMetadata.UpdatedAt, m.LastEdited = stamp, stamp, stamp
	m.GameVersion, m.GameBuildNumber, m.BlockCount, m.PCU = v.Version, v.Build, f.Blocks, pcu
	var text bytes.Buffer
	e := json.NewEncoder(&text)
	e.SetEscapeHTML(false)
	e.SetIndent("", "  ")
	if err := e.Encode(i); err != nil {
		return err
	}

	z := zip.NewWriter(w)
	folder := FolderName(name)
	for _, x := range []struct {
		name string
		data []byte
	}{{"grid.json.vrb", f.Grid}, {"snapshot.vrb", f.Snapshot}, {".container-info", text.Bytes()}, {"icon.png", icon}} {
		if x.data == nil {
			continue
		}
		p, err := z.CreateHeader(&zip.FileHeader{Name: folder + "/" + x.name, Method: zip.Deflate, Modified: now})
		if err != nil {
			return err
		}
		if _, err := p.Write(x.data); err != nil {
			return err
		}
	}
	return z.Close()
}

// FolderName makes a name that Windows allows for a folder.
func FolderName(name string) string {
	name = strings.Map(func(r rune) rune {
		if strings.ContainsRune(`<>:"/\|?*`, r) {
			return '-'
		}
		if !unicode.IsPrint(r) {
			return -1
		}
		return r
	}, name)
	if r := []rune(name); len(r) > 80 {
		name = string(r[:80])
	}
	name = strings.Trim(name, " .")
	switch strings.ToUpper(name) {
	case "", "CON", "PRN", "AUX", "NUL":
		return "Ship"
	}
	return name
}
